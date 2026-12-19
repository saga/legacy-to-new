# Reconstruct the vendored Mermaid bundle

The upstream `mermaid.min.js` file is preserved as four contiguous UTF-8 fragments in this directory:

- `mermaid.min.js.parts/part-001`
- `mermaid.min.js.parts/part-002`
- `mermaid.min.js.parts/part-003`
- `mermaid.min.js.parts/part-004`

Run from this directory to recreate the original file:

```sh
cat mermaid.min.js.parts/part-* > mermaid.min.js
```

The split only avoids a single-file content limit in the repository transport. Do not edit individual fragments. The upstream license is in `../LICENSE-mermaid.txt`; the plugin-wide Apache-2.0 license is at the mirrored plugin root.
