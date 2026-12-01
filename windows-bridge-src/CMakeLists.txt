cmake_minimum_required(VERSION 3.15)
project(MediaBridge LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Enable C++/WinRT (Modern C++20, no /ZW required)
add_compile_options(/EHsc)
add_definitions(-D_WIN32_WINNT=0x0A00) # Target Windows 10

add_executable(MediaBridge main.cpp)

# Link Windows Runtime & WIC libraries
target_link_libraries(MediaBridge PRIVATE
    WindowsApp.lib
    windowscodecs.lib
    ole32.lib
)

# Static CRT (/MT) + size optimization for standalone distribution
if(MSVC)
    set_property(TARGET MediaBridge PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
    target_compile_options(MediaBridge PRIVATE /O2 /GL)
    target_link_options(MediaBridge PRIVATE /LTCG)
endif()
