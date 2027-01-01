cmake_minimum_required(VERSION 3.22)
project(shirosound C)

add_library(shirosound SHARED sound_restart.c)
target_compile_options(shirosound PRIVATE -Wall -Wextra -Werror -fvisibility=hidden)
# global: libmpv, loaded after this library, then finds slCreateEngine here first.
target_link_options(shirosound PRIVATE -Wl,-z,global)
target_link_libraries(shirosound OpenSLES)
