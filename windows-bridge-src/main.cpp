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
#include <winrt/Windows.Storage.Streams.h>
#include <wincodec.h>
#include <objidl.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <locale>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>

using namespace winrt;
using namespace Windows::Foundation;
using namespace Windows::Media::Control;
using namespace Windows::Storage::Streams;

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

constexpr int kArtworkMaxDim = 256;
constexpr size_t kMaxRawThumbnailBytes = 32 * 1024 * 1024;
constexpr size_t kMaxEncodedArtworkBytes = 2 * 1024 * 1024;

std::string Fnv1a64HexWithLen(const uint8_t* data, size_t len) {
    uint64_t hash = 14695981039346656037ULL;
    for (size_t i = 0; i < len; ++i) {
        hash ^= data[i];
        hash *= 1099511628211ULL;
    }
    std::ostringstream o;
    o.imbue(std::locale::classic());
    o << std::hex << std::setw(16) << std::setfill('0') << hash << '_' << std::dec << len;
    return o.str();
}

std::string Base64Encode(const uint8_t* data, size_t len) {
    static constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve(((len + 2) / 3) * 4);
    for (size_t i = 0; i < len; i += 3) {
        uint32_t triple = static_cast<uint32_t>(data[i]) << 16;
        const bool hasSecond = (i + 1) < len;
        const bool hasThird = (i + 2) < len;
        if (hasSecond) triple |= static_cast<uint32_t>(data[i + 1]) << 8;
        if (hasThird) triple |= static_cast<uint32_t>(data[i + 2]);

        out.push_back(kAlphabet[(triple >> 18) & 0x3F]);
        out.push_back(kAlphabet[(triple >> 12) & 0x3F]);
        out.push_back(hasSecond ? kAlphabet[(triple >> 6) & 0x3F] : '=');
        out.push_back(hasThird ? kAlphabet[triple & 0x3F] : '=');
    }
    return out;
}

std::vector<uint8_t> ReadThumbnailBytes(GlobalSystemMediaTransportControlsSessionMediaProperties const& props) {
    try {
        auto thumbRef = props.Thumbnail();
        if (!thumbRef) return {};
        auto stream = thumbRef.OpenReadAsync().get();
        if (!stream) return {};
        const uint64_t size = stream.Size();
        if (size == 0 || size > kMaxRawThumbnailBytes) return {};

        DataReader reader(stream.GetInputStreamAt(0));
        const uint32_t loaded = reader.LoadAsync(static_cast<uint32_t>(size)).get();
        if (loaded == 0) return {};

        std::vector<uint8_t> bytes(loaded);
        reader.ReadBytes(bytes);
        return bytes;
    } catch (...) {
        return {};
    }
}

std::vector<uint8_t> ScaleToBoundedPng(const std::vector<uint8_t>& raw) {
    if (raw.empty() || raw.size() > kMaxRawThumbnailBytes) return {};

    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool uninit = SUCCEEDED(comHr);
    std::vector<uint8_t> encoded;

    do {
        winrt::com_ptr<IWICImagingFactory> factory;
        if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())))) {
            break;
        }
        winrt::com_ptr<IWICStream> inStream;
        if (FAILED(factory->CreateStream(inStream.put()))) break;
        if (FAILED(inStream->InitializeFromMemory(const_cast<BYTE*>(raw.data()), static_cast<DWORD>(raw.size())))) {
            break;
        }
        winrt::com_ptr<IWICBitmapDecoder> decoder;
        if (FAILED(factory->CreateDecoderFromStream(inStream.get(), nullptr, WICDecodeMetadataCacheOnLoad, decoder.put()))) {
            break;
        }
        winrt::com_ptr<IWICBitmapFrameDecode> frame;
        if (FAILED(decoder->GetFrame(0, frame.put()))) break;

        UINT width = 0, height = 0;
        if (FAILED(frame->GetSize(&width, &height)) || width == 0 || height == 0 || width > 16384 || height > 16384) {
            break;
        }

        UINT outW = width, outH = height;
        if (static_cast<int>(width) > kArtworkMaxDim || static_cast<int>(height) > kArtworkMaxDim) {
            if (width >= height) {
                outW = static_cast<UINT>(kArtworkMaxDim);
                outH = std::max(1u, static_cast<UINT>((static_cast<uint64_t>(height) * kArtworkMaxDim + width / 2) / width));
            } else {
                outH = static_cast<UINT>(kArtworkMaxDim);
                outW = std::max(1u, static_cast<UINT>((static_cast<uint64_t>(width) * kArtworkMaxDim + height / 2) / height));
            }
        }

        winrt::com_ptr<IWICBitmapSource> source;
        source.copy_from(frame.get());
        if (outW != width || outH != height) {
            winrt::com_ptr<IWICBitmapScaler> scaler;
            if (FAILED(factory->CreateBitmapScaler(scaler.put()))) break;
            if (FAILED(scaler->Initialize(frame.get(), outW, outH, WICBitmapInterpolationModeFant))) break;
            source.copy_from(scaler.get());
        }

        winrt::com_ptr<IStream> outStream;
        if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, outStream.put()))) break;

        winrt::com_ptr<IWICBitmapEncoder> encoder;
        if (FAILED(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.put()))) break;
        if (FAILED(encoder->Initialize(outStream.get(), WICBitmapEncoderNoCache))) break;

        winrt::com_ptr<IWICBitmapFrameEncode> encFrame;
        if (FAILED(encoder->CreateNewFrame(encFrame.put(), nullptr))) break;
        if (FAILED(encFrame->Initialize(nullptr)) || FAILED(encFrame->SetSize(outW, outH))) break;

        WICPixelFormatGUID pf = GUID_WICPixelFormat32bppBGRA;
        if (FAILED(encFrame->SetPixelFormat(&pf))) break;

        winrt::com_ptr<IWICBitmapSource> converted;
        if (FAILED(WICConvertBitmapSource(pf, source.get(), converted.put()))) break;
        if (FAILED(encFrame->WriteSource(converted.get(), nullptr))) break;
        if (FAILED(encFrame->Commit()) || FAILED(encoder->Commit())) break;

        HGLOBAL hglobal = nullptr;
        STATSTG stat = {};
        if (FAILED(GetHGlobalFromStream(outStream.get(), &hglobal)) || FAILED(outStream->Stat(&stat, STATFLAG_NONAME))) {
            break;
        }
        if (stat.cbSize.QuadPart == 0 || stat.cbSize.QuadPart > kMaxEncodedArtworkBytes) break;

        const void* locked = GlobalLock(hglobal);
        if (!locked) break;
        const auto* bytes = static_cast<const uint8_t*>(locked);
        encoded.assign(bytes, bytes + static_cast<size_t>(stat.cbSize.QuadPart));
        GlobalUnlock(hglobal);
    } while (false);

    if (uninit) {
        CoUninitialize();
    }
    return encoded;
}

struct MediaState {
    std::string title;
    std::string artist;
    std::string album;
    std::string bundleId;
    std::string artworkId;
    int artworkRetryCount = 0;
    bool isPlaying = false;
    double lastElapsed = -1.0;
    double lastDuration = -1.0;
    double lastRate = 0.0;
    std::chrono::steady_clock::time_point lastEmitTime = std::chrono::steady_clock::now();
    bool hasEmitted = false;
};

MediaState g_state;
std::atomic<bool> g_artworkEnabled{ false };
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
        << "\"bundleIdentifier\":\"\","
        << "\"artworkId\":\"\""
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
                    std::string artworkId;
                    std::string artworkDataB64;
                    const bool artworkEnabled = g_artworkEnabled.load();

                    bool needProps = currentForce;
                    bool retryArtwork = false;
                    std::string prevArtworkId;
                    int prevRetryCount = 0;
                    bool prevHasEmitted = false;
                    std::string prevTitle;
                    std::string prevArtist;
                    std::string prevAlbum;
                    std::string prevBundleId;
                    {
                        std::lock_guard<std::mutex> lock(g_stateMutex);
                        prevHasEmitted = g_state.hasEmitted;
                        prevTitle = g_state.title;
                        prevArtist = g_state.artist;
                        prevAlbum = g_state.album;
                        prevBundleId = g_state.bundleId;
                        prevArtworkId = g_state.artworkId;
                        prevRetryCount = g_state.artworkRetryCount;

                        if (!g_state.hasEmitted || g_state.title.empty() || bundleId != g_state.bundleId) {
                            needProps = true;
                        }
                        if (artworkEnabled && g_state.artworkId.empty() && g_state.artworkRetryCount < 3) {
                            retryArtwork = true;
                        }
                        if (!needProps && !retryArtwork) {
                            title = g_state.title;
                            artist = g_state.artist;
                            album = g_state.album;
                            artworkId = artworkEnabled ? g_state.artworkId : std::string{};
                        }
                    }

                    int nextRetryCount = prevRetryCount;
                    if (needProps || retryArtwork) {
                        auto props = session.TryGetMediaPropertiesAsync().get();
                        if (props) {
                            title = winrt::to_string(props.Title());
                            artist = winrt::to_string(props.Artist());
                            album = winrt::to_string(props.AlbumTitle());
                            const bool trackSwitched = !prevHasEmitted || title != prevTitle || artist != prevArtist
                                || album != prevAlbum || bundleId != prevBundleId;
                            if (trackSwitched) {
                                prevArtworkId.clear();
                                prevRetryCount = 0;
                            }

                            if (artworkEnabled) {
                                auto rawThumb = ReadThumbnailBytes(props);
                                if (!rawThumb.empty()) {
                                    const std::string candidateId = Fnv1a64HexWithLen(rawThumb.data(), rawThumb.size());
                                    if (candidateId != prevArtworkId) {
                                        auto pngBytes = ScaleToBoundedPng(rawThumb);
                                        if (!pngBytes.empty()) {
                                            artworkId = candidateId;
                                            artworkDataB64 = Base64Encode(pngBytes.data(), pngBytes.size());
                                        }
                                    } else {
                                        artworkId = prevArtworkId;
                                    }
                                    nextRetryCount = 0;
                                } else {
                                    // Preserve existing artwork when the same track loops and SMTC transiently omits Thumbnail().
                                    artworkId = prevArtworkId;
                                    nextRetryCount = trackSwitched ? 0 : std::min(3, prevRetryCount + 1);
                                }
                            } else {
                                nextRetryCount = 0;
                            }
                        } else {
                            title = prevTitle;
                            artist = prevArtist;
                            album = prevAlbum;
                            artworkId = artworkEnabled ? prevArtworkId : std::string{};
                        }
                    }

                    auto now = std::chrono::steady_clock::now();
                    bool shouldEmit = false;
                    {
                        std::lock_guard<std::mutex> lock(g_stateMutex);
                        double timeSinceLastEmit = std::chrono::duration<double>(now - g_state.lastEmitTime).count();
                        bool metadataChanged = !g_state.hasEmitted || title != g_state.title || artist != g_state.artist || album != g_state.album || bundleId != g_state.bundleId;
                        bool artworkChanged = artworkId != g_state.artworkId;
                        bool stateChanged = isPlaying != g_state.isPlaying;
                        bool durationChanged = std::abs(durationSec - g_state.lastDuration) > 0.5;
                        double effectiveRate = isPlaying ? rate : 0.0;
                        bool rateChanged = std::abs(effectiveRate - g_state.lastRate) > 0.01;
                        bool timeJumped = std::abs(currentTime - g_state.lastElapsed) > 1.0;

                        g_state.artworkRetryCount = nextRetryCount;
                        shouldEmit = metadataChanged || artworkChanged || stateChanged || durationChanged || rateChanged || timeJumped || (isPlaying && timeSinceLastEmit >= 1.0);
                        if (shouldEmit) {
                            g_state.title = title;
                            g_state.artist = artist;
                            g_state.album = album;
                            g_state.bundleId = bundleId;
                            g_state.artworkId = artworkId;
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
                            << "\"bundleIdentifier\":\"" << EscapeJsonUtf8(bundleId) << "\","
                            << "\"artworkId\":\"" << EscapeJsonUtf8(artworkId) << "\"";
                        if (!artworkDataB64.empty()) {
                            out << ",\"artworkMime\":\"image/png\""
                                << ",\"artworkData\":\"" << artworkDataB64 << "\"";
                        }
                        out << "}}";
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

        // Keep alive until parent closes stdin; also accept artwork toggle commands
        std::string input;
        while (std::getline(std::cin, input)) {
            if (!input.empty() && input.back() == '\r') {
                input.pop_back();
            }
            if (input == "artwork=1") {
                if (!g_artworkEnabled.exchange(true)) {
                    GlobalSystemMediaTransportControlsSession current{ nullptr };
                    {
                        std::lock_guard<std::mutex> sLock(g_sessionMutex);
                        current = g_currentSession;
                    }
                    if (current) {
                        EmitMediaInfo(current, true);
                    }
                }
            } else if (input == "artwork=0") {
                if (g_artworkEnabled.exchange(false)) {
                    std::lock_guard<std::mutex> lock(g_stateMutex);
                    g_state.artworkId.clear();
                    g_state.artworkRetryCount = 0;
                }
            }
        }

        manager.CurrentSessionChanged(sessionToken);
        UpdateSession(nullptr);
    } catch (hresult_error const& ex) {
        std::cerr << "Error: " << winrt::to_string(ex.message()) << std::endl;
        return 1;
    }

    return 0;
}
