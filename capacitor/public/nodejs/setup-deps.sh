#!/bin/bash
set -euo pipefail
shopt -s nullglob

# Build native Node.js addons for Android
# This script is intended to be run inside the Docker container defined in Dockerfile
# It cross-compiles native modules for arm, arm64, and x86_64 Android targets

if [ -d "node_modules" ]; then
    echo "node_modules already exists, skipping pnpm install"
else
    pnpm install --frozen-lockfile --ignore-workspace --ignore-scripts
fi

toolchain_folder=$NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64/bin
export PATH=$toolchain_folder:$PATH:$NDK_ROOT/prebuilt/linux-x86_64/bin   # the NDK's own make when the host has none

# nodejs-mobile-gyp is not a dependency of this package: install it on the side (fixed version), so the lockfile stays as it is.
GYP_DIR=$(mktemp -d)
trap 'rm -rf "$GYP_DIR"' EXIT
npm install --prefix "$GYP_DIR" --no-audit --no-fund --no-package-lock nodejs-mobile-gyp@0.4.0 > /dev/null
export npm_config_node_gyp=$GYP_DIR/node_modules/nodejs-mobile-gyp/bin/node-gyp.js
[ -f "$npm_config_node_gyp" ] || { echo "nodejs-mobile-gyp could not be installed"; exit 1; }

toolchain_target_archs=(armv7a aarch64 x86_64)
node_target_arch=(arm arm64 x64)
android_api_levels=(eabi24 "24" "24")
elf_machines=("ARM" "AArch64" "Advanced Micro Devices X86-64")

for ((i=0;i<${#toolchain_target_archs[@]};i++)); do
  toolchain_target_arch=${toolchain_target_archs[i]}
  node_target_arch=${node_target_arch[i]}
  android_api_level=${android_api_levels[i]}

  export CC=$toolchain_folder/${toolchain_target_arch}-linux-android${android_api_level}-clang
  export CXX=$toolchain_folder/${toolchain_target_arch}-linux-android${android_api_level}-clang++
  export LINK=$toolchain_folder/${toolchain_target_arch}-linux-android${android_api_level}-clang++
  export AR=$toolchain_folder/llvm-ar

  export npm_config_verbose=1
  export npm_config_nodedir=${LIBNODE_PATH}
  export npm_config_arch=${node_target_arch}
  export npm_config_plaform=android
  export npm_config_format=make-android
  # gyp reads GYP_DEFINES; nodejs-mobile's common.gypi needs android_ndk_path.
  export GYP_DEFINES="target_arch=$node_target_arch v8_target_arch=$node_target_arch android_target_arch=$node_target_arch host_os=linux OS=android android_ndk_path=$NDK_ROOT"

  # pnpm 10 refuses `pnpm rebuild --build-from-source`, and npm's rebuild picks a plain node-gyp: every package with a binding.gyp is
  # built with nodejs-mobile-gyp directly.
  echo "Rebuilding for $node_target_arch"
  for package_dir in node_modules/*; do
    [ -f "$package_dir/binding.gyp" ] || continue
    (cd "$package_dir" && rm -rf build && node "$npm_config_node_gyp" rebuild --arch="$node_target_arch" --nodedir="$LIBNODE_PATH" -- -f make-android) || exit 1

    files=("$package_dir"/build/Release/*.node)
    if [ ${#files[@]} -eq 0 ]; then
      echo "No native output for $package_dir ($node_target_arch)" >&2
      exit 1
    fi
    for file in "${files[@]}"; do
      if ! "$toolchain_folder/llvm-readelf" --file-header "$file" | grep -E "Machine:[[:space:]]+${elf_machines[i]}$" > /dev/null; then
        echo "Unexpected native architecture for $file (expected $node_target_arch)" >&2
        exit 1
      fi
      echo "moving prebuild for ${package_dir##*/} ($file)"
      mkdir -p "$package_dir/prebuilds/android-$node_target_arch"
      mv "$file" "$package_dir/prebuilds/android-$node_target_arch/node.napi.node"
    done
    rm -r "$package_dir/build/"
  done
done
