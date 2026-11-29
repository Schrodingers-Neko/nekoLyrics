#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Media.Control.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <locale>
#include <mutex>
#include <sstream>
#include <string>

using namespace winrt;
using namespace Windows::Foundation;
using namespace Windows::Media::Control;

std::string EscapeJsonUtf8(const std::string& utf8) {
    std::ostringstream o;
    o.imbue(std::locale::classic());
    for (unsigned char c : utf8) {
        switch (c) {
            case '"': o << "\\\""; break;
            case '\\': o << "\\\\"; break;
            case '\b': o << "\\b"; break;
            case '\f': o << "\\f"; break;
            case '\n': o << "\\n"; break;
            case '\r': o << "\\r"; break;
            case '\t': o << "\\t"; break;
            default:
                if (c < 0x20) {
                    o << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(c) << std::dec;
                } else {
                    o << static_cast<char>(c);
                }
                break;
        }
    }
    return o.str();
}

std::string HStringToEscapedJson(const hstring& s) {
    return EscapeJsonUtf8(winrt::to_string(s));
}

long long NowUnixMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()
    ).count();
}

struct MediaState {
    std::string title;
    std::string artist;
    std::string album;
    std::string bundleId;
    bool isPlaying = false;
    double lastElapsed = -1.0;
    double lastDuration = -1.0;
    double lastRate = 0.0;
    std::chrono::steady_clock::time_point lastEmitTime = std::chrono::steady_clock::now();
    bool hasEmitted = false;
};

MediaState g_state;
std::mutex g_stateMutex;
std::mutex g_stdoutMutex;
std::mutex g_sessionMutex;
std::mutex g_emitQueueMutex;

bool g_isEmitting = false;
bool g_pendingEmit = false;
bool g_pendingForceMetadata = false;

GlobalSystemMediaTransportControlsSession g_currentSession{ nullptr };
event_token g_tokenProps{};
event_token g_tokenPlayback{};
event_token g_tokenTimeline{};

void WriteJsonLine(const std::string& jsonLine) {
    std::lock_guard<std::mutex> lock(g_stdoutMutex);
    std::cout << jsonLine << '\n' << std::flush;
}

void EmitStoppedPayload() {
    {
        std::lock_guard<std::mutex> lock(g_stateMutex);
        g_state = MediaState{};
    }
    std::ostringstream out;
    out.imbue(std::locale::classic());
    out << "{\"payload\":{"
        << "\"title\":\"\","
        << "\"artist\":\"\","
        << "\"album\":\"\","
        << "\"playbackRate\":0,"
        << "\"playing\":false,"
        << "\"elapsedTime\":0,"
        << "\"duration\":0,"
        << "\"sampledAtUnixMs\":" << NowUnixMs() << ","
        << "\"bundleIdentifier\":\"\""
        << "}}";
    WriteJsonLine(out.str());
}

void EmitMediaInfo(GlobalSystemMediaTransportControlsSession const& sessionArg, bool forceMetadata) {
    {
        std::lock_guard<std::mutex> qLock(g_emitQueueMutex);
        if (g_isEmitting) {
            g_pendingEmit = true;
            if (forceMetadata) {
                g_pendingForceMetadata = true;
            }
            return;
        }
        g_isEmitting = true;
    }

    bool currentForce = forceMetadata;
    while (true) {
        GlobalSystemMediaTransportControlsSession session{ nullptr };
        {
            std::lock_guard<std::mutex> sLock(g_sessionMutex);
            session = g_currentSession ? g_currentSession : sessionArg;
        }

        if (!session) {
            EmitStoppedPayload();
        } else {
            try {
                auto playback = session.GetPlaybackInfo();
                auto timeline = session.GetTimelineProperties();

                if (playback && timeline) {
                    bool isPlaying = playback.PlaybackStatus() == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;

                    double startSec = std::chrono::duration<double>(timeline.StartTime()).count();
                    double endSec = std::chrono::duration<double>(timeline.EndTime()).count();
                    double durationSec = std::max(0.0, endSec - startSec);
                    double rawPosSec = std::chrono::duration<double>(timeline.Position()).count() - startSec;
                    double currentTime = std::max(0.0, rawPosSec);

                    double rate = 1.0;
                    if (auto rateRef = playback.PlaybackRate()) {
                        double r = rateRef.Value();
                        if (std::isfinite(r) && r > 0.0) {
                            rate = r;
                        }
                    }

                    if (isPlaying) {
                        auto lastUpdated = timeline.LastUpdatedTime();
                        if (lastUpdated.time_since_epoch().count() > 0) {
                            double ageSec = std::chrono::duration<double>(winrt::clock::now() - lastUpdated).count();
                            if (ageSec > 0.0 && ageSec < 300.0) {
                                currentTime += ageSec * rate;
                            }
                        }
                    }
                    if (durationSec > 0.0) {
                        currentTime = std::min(currentTime, durationSec);
                    }

                    std::string title;
                    std::string artist;
                    std::string album;
                    std::string bundleId = winrt::to_string(session.SourceAppUserModelId());

                    bool needProps = currentForce;
                    {
                        std::lock_guard<std::mutex> lock(g_stateMutex);
                        if (!g_state.hasEmitted || g_state.title.empty() || bundleId != g_state.bundleId) {
                            needProps = true;
                        }
                        if (!needProps) {
                            title = g_state.title;
                            artist = g_state.artist;
                            album = g_state.album;
                        }
                    }

                    if (needProps) {
                        auto props = session.TryGetMediaPropertiesAsync().get();
                        if (props) {
                            title = winrt::to_string(props.Title());
                            artist = winrt::to_string(props.Artist());
                            album = winrt::to_string(props.AlbumTitle());
                        }
                    }

                    auto now = std::chrono::steady_clock::now();
                    bool shouldEmit = false;
                    {
                        std::lock_guard<std::mutex> lock(g_stateMutex);
                        double timeSinceLastEmit = std::chrono::duration<double>(now - g_state.lastEmitTime).count();
                        bool metadataChanged = !g_state.hasEmitted || title != g_state.title || artist != g_state.artist || album != g_state.album || bundleId != g_state.bundleId;
                        bool stateChanged = isPlaying != g_state.isPlaying;
                        bool durationChanged = std::abs(durationSec - g_state.lastDuration) > 0.5;
                        double effectiveRate = isPlaying ? rate : 0.0;
                        bool rateChanged = std::abs(effectiveRate - g_state.lastRate) > 0.01;
                        bool timeJumped = std::abs(currentTime - g_state.lastElapsed) > 1.0;

                        shouldEmit = metadataChanged || stateChanged || durationChanged || rateChanged || timeJumped || (isPlaying && timeSinceLastEmit >= 1.0);
                        if (shouldEmit) {
                            g_state.title = title;
                            g_state.artist = artist;
                            g_state.album = album;
                            g_state.bundleId = bundleId;
                            g_state.isPlaying = isPlaying;
                            g_state.lastElapsed = currentTime;
                            g_state.lastDuration = durationSec;
                            g_state.lastRate = effectiveRate;
                            g_state.lastEmitTime = now;
                            g_state.hasEmitted = true;
                        }
                    }

                    if (shouldEmit) {
                        std::ostringstream out;
                        out.imbue(std::locale::classic());
                        out << std::fixed << std::setprecision(3)
                            << "{\"payload\":{"
                            << "\"title\":\"" << EscapeJsonUtf8(title) << "\","
                            << "\"artist\":\"" << EscapeJsonUtf8(artist) << "\","
                            << "\"album\":\"" << EscapeJsonUtf8(album) << "\","
                            << "\"playbackRate\":" << (isPlaying ? rate : 0.0) << ","
                            << "\"playing\":" << (isPlaying ? "true" : "false") << ","
                            << "\"elapsedTime\":" << currentTime << ","
                            << "\"duration\":" << durationSec << ","
                            << "\"sampledAtUnixMs\":" << NowUnixMs() << ","
                            << "\"bundleIdentifier\":\"" << EscapeJsonUtf8(bundleId) << "\""
                            << "}}";
                        WriteJsonLine(out.str());
                    }
                }
            } catch (...) {
                // Ignore transient WinRT COM errors when a media session closes mid-query.
            }
        }

        std::lock_guard<std::mutex> qLock(g_emitQueueMutex);
        if (g_pendingEmit) {
            currentForce = g_pendingForceMetadata;
            g_pendingEmit = false;
            g_pendingForceMetadata = false;
            continue;
        }
        g_isEmitting = false;
        break;
    }
}

void UpdateSession(GlobalSystemMediaTransportControlsSession const& session) {
    {
        std::lock_guard<std::mutex> sLock(g_sessionMutex);
        if (g_currentSession) {
            try {
                g_currentSession.MediaPropertiesChanged(g_tokenProps);
                g_currentSession.PlaybackInfoChanged(g_tokenPlayback);
                g_currentSession.TimelinePropertiesChanged(g_tokenTimeline);
            } catch (...) {}
        }

        g_currentSession = session;

        if (g_currentSession) {
            g_tokenProps = g_currentSession.MediaPropertiesChanged([](auto const& s, auto const&) { EmitMediaInfo(s, true); });
            g_tokenPlayback = g_currentSession.PlaybackInfoChanged([](auto const& s, auto const&) { EmitMediaInfo(s, false); });
            g_tokenTimeline = g_currentSession.TimelinePropertiesChanged([](auto const& s, auto const&) { EmitMediaInfo(s, false); });
        }
    }

    if (session) {
        EmitMediaInfo(session, true);
    } else {
        EmitStoppedPayload();
    }
}

int main() {
    init_apartment();
    SetConsoleOutputCP(CP_UTF8);

    try {
        auto manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().get();

        UpdateSession(manager.GetCurrentSession());

        auto sessionToken = manager.CurrentSessionChanged([](auto const& sender, auto const&) {
            UpdateSession(sender.GetCurrentSession());
        });

        // Keep alive until parent closes stdin
        std::string input;
        while (std::getline(std::cin, input)) {
            // Drain any newline input
        }

        manager.CurrentSessionChanged(sessionToken);
        UpdateSession(nullptr);
    } catch (hresult_error const& ex) {
        std::cerr << "Error: " << winrt::to_string(ex.message()) << std::endl;
        return 1;
    }

    return 0;
}
