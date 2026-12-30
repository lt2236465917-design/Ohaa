cmake_minimum_required(VERSION 3.24)
project(ohaa_minicpm LANGUAGES C CXX)
include(FetchContent)

# Only the language model and the audio encoder are needed. No web UI, TTS,
# vision, server, Python environment or compiler is required on the user's Mac.
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
# Embedding in this ggml revision ships shader *source*, which compiles on
# first use. Compile at build time when the Mac has the Metal toolchain.
set(embed_metal ON)
if(APPLE)
  execute_process(COMMAND xcrun -sdk macosx --find metallib
    RESULT_VARIABLE metallib_status OUTPUT_QUIET ERROR_QUIET)
  if(metallib_status EQUAL 0)
    set(embed_metal OFF)
  else()
    message(WARNING "Metal toolchain unavailable; MiniCPM will compile shaders on first use")
  endif()
endif()
set(GGML_METAL_EMBED_LIBRARY ${embed_metal} CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
FetchContent_Declare(llama_core
  URL https://codeload.github.com/ggml-org/llama.cpp/tar.gz/refs/tags/b13792
  URL_HASH SHA256=54c84cdd2a20031dfdff098dd5b439cde476bc2fc276ef299aae323720ecdeff)
FetchContent_Declare(omni
  URL https://codeload.github.com/OpenBMB/llama.cpp-omni/tar.gz/a64932ec615e1463158129feaf2f0752d0c07a2e
  URL_HASH SHA256=67ec8aa59fbdf96cd016f44accb2074ddc3194d813ff1b4731a4dc06ab9655de
  SOURCE_SUBDIR tools/omni/audition-only)
FetchContent_MakeAvailable(llama_core omni)

add_executable(minicpm-helper main.cpp ${omni_SOURCE_DIR}/tools/omni/audition.cpp)
target_include_directories(minicpm-helper PRIVATE ${omni_SOURCE_DIR}/tools/omni ${omni_SOURCE_DIR}/vendor)
target_compile_features(minicpm-helper PRIVATE cxx_std_17)
target_link_libraries(minicpm-helper PRIVATE llama ggml)
if(TARGET ggml-metal-lib)
  # The helper is built by name, so ggml's ALL target alone is not enough.
  add_dependencies(minicpm-helper ggml-metal-lib)
  get_directory_property(metal_libraries DIRECTORY "${llama_core_SOURCE_DIR}/ggml/src/ggml-metal"
    DEFINITION METALLIB_FILES)
  install(FILES ${metal_libraries} DESTINATION . COMPONENT minicpm)
endif()
install(TARGETS minicpm-helper RUNTIME DESTINATION . COMPONENT minicpm)
install(FILES ${llama_core_SOURCE_DIR}/LICENSE DESTINATION . RENAME llama-LICENSE COMPONENT minicpm)
install(FILES ${omni_SOURCE_DIR}/LICENSE DESTINATION . RENAME omni-LICENSE COMPONENT minicpm)
