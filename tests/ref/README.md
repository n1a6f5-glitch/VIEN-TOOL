# tests/ref — optional C++ reference dumper

`dump` is an optional C++ cross-check for the JS PSB parser in `tests/psb-ref.mjs`. It is built locally from `psb.cpp` / `psb.hpp` (third-party, unclear license, not distributed and git-ignored) plus `dump.cpp`.

- The binary is git-ignored and must never be committed.
- `psb-ref.mjs` only runs it on Linux and only when its SHA-256 matches `dump.sha256`; otherwise it prints `SKIP C++ cross-check (...)` and runs the JS checks alone.
- CI does not have the binary, so the cross-check never runs there.
