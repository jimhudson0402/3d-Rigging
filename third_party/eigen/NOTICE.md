# Eigen 3.4.0

The optional exact sparse factorization adapter uses unmodified Eigen 3.4.0 headers.
Eigen is primarily licensed under the Mozilla Public License 2.0; applicable BSD notices are also preserved.
The build defines `EIGEN_MPL2_ONLY` so LGPL-only Eigen components cannot be included.

Source code, including original per-file copyright notices, is available in this repository at
`native/facerig/vendor/eigen/Eigen/`, and from the official upstream source:

https://gitlab.com/libeigen/eigen/-/tree/3147391d946bb4b6c68edd901f2add6ac1f31f8c

Exact original source archive:
https://gitlab.com/libeigen/eigen/-/archive/3.4.0/eigen-3.4.0.tar.gz

SHA256: `8586084f71f9bde545ee7fa6d00288b264a2b7ac3607b974e54d13e7162c1c72`.
Version/tag: 3.4.0; commit: `3147391d946bb4b6c68edd901f2add6ac1f31f8c`.
See `COPYING.MPL2`, `COPYING.BSD` and `COPYING.README` for the license terms.
The optional adapter is selected explicitly; vendoring these headers does not select it as the application default.
