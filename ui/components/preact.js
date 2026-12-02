// ui/components/preact.js — the single import point for the vendored Preact + htm bundle,
// so an upgrade touches one path. See vendor/README.md.
export {
  h, html, render, createContext, useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext
} from '../../vendor/preact/standalone.module.js';
