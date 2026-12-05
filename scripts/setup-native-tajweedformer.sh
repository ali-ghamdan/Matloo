#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENDOR_LIB_DIR="${REPO_ROOT}/src-tauri/vendor/lib"

OS="$(uname -s)"
ARCH="$(uname -m)"
if [[ "${OS}" != "Linux" || "${ARCH}" != "x86_64" ]]; then
  echo "This script is only required on Linux x86_64 (detected ${OS} ${ARCH})."
  exit 0
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

cd "${WORK_DIR}"
curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.0.3/qlcore-4.0.3-linux-x64.tar.gz
curl -fsSLO https://cdn.quranlab.ai/sdk/native/4.0.3/SHA256SUMS
grep "qlcore-4.0.3-linux-x64.tar.gz" SHA256SUMS | sha256sum -c -

mkdir -p "${WORK_DIR}/qlcore"
tar -xzf qlcore-4.0.3-linux-x64.tar.gz -C "${WORK_DIR}/qlcore"

git clone --depth 1 --branch 4.0.3 https://github.com/Quran-Lab/tajweedformer-c.git
cmake -S tajweedformer-c -B tajweedformer-c/build -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DQLCORE_DIR="${WORK_DIR}/qlcore"
cmake --build tajweedformer-c/build --target tajweedformer

mkdir -p "${VENDOR_LIB_DIR}"
cp tajweedformer-c/build/libtajweedformer.so "${VENDOR_LIB_DIR}/"
cp "${WORK_DIR}/qlcore/qlcore.so" "${VENDOR_LIB_DIR}/"

echo "Installed native libraries in ${VENDOR_LIB_DIR}:"
ls -lh "${VENDOR_LIB_DIR}/libtajweedformer.so" "${VENDOR_LIB_DIR}/qlcore.so"
