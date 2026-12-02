# vendor/

Third-party files copied verbatim into the repo (no bundler, no runtime npm dependency).

| File | Package | Version | Source | License |
|---|---|---|---|---|
| `preact/standalone.module.js` | `htm` (`htm/preact/standalone.module.js`, bundles Preact 10 + hooks) | htm 3.1.1 | `npm pack htm@3.1.1` → `package/preact/standalone.module.js` | htm: Apache-2.0 (`preact/LICENSE-htm`); Preact: MIT (`preact/LICENSE-preact`, from `preact@10.7.1`) |

SHA-256 of `preact/standalone.module.js`: `72284e8e9079c87817145df1110f74e8a2aa040b2fc384922e18dfcb46fc1fd7` (13,194 bytes).

Exports used by `ui/`: `h`, `html`, `render`, `useState`, `useEffect`, `useLayoutEffect`, `useRef`, `useMemo`, `useCallback`, `createContext`, `useContext`.

To upgrade: `npm pack htm@<version>`, copy the same file, update this table and the checksum, run `npm run gen:shell`.
