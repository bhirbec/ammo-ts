# ammo-ts

TypeScript bindings for [ammo.js](https://github.com/kripken/ammo.js), the WebAssembly build of the
[Bullet Physics](https://github.com/bulletphysics/bullet3) engine: the WASM binary, full type
definitions and a **single-namespace** ESM entry, used as both a runtime value and
a type, like `import * as THREE from 'three'`.

It ships the WASM build plus a generated ESM entry, so consumers just install it and import — no
vendoring, no hand-written wrapper, no build step on the consumer side.

> Built on [kripken/ammo.js](https://github.com/kripken/ammo.js) (zlib) and the type-generation
> approach of [giniedp/ammojs-typed](https://github.com/giniedp/ammojs-typed) (MIT). See LICENSE.

## Usage

```ts
import * as Ammo from 'ammo-ts';   // the alias is yours to pick

new Ammo.btVector3(1, 2, 3);   // value (constructor)
let v: Ammo.btVector3;         // type
```

The WASM runtime is bootstrapped once via top-level `await` inside the package, so it is ready
before any importer runs — no `.then()` and no "undefined until loaded" footgun. Because of the
top-level await, the consumer's bundler must target **es2022 or newer** (e.g. Vite
`build.target: 'es2022'`).

The WASM binary is located via `new URL('./ammo.wasm.wasm', import.meta.url)`, so a bundler like
Vite fingerprints it and resolves an absolute, route-independent URL automatically — no
`locateFile` override and no static-copy step in the consumer. With Vite, exclude this package
from dep pre-bundling so the asset URL resolves correctly:

```ts
// vite.config.ts
optimizeDeps: { exclude: ['ammo-ts'] }
```

### Install (git dependency)

```jsonc
// package.json
"dependencies": {
  "ammo-ts": "github:bhirbec/ammo-ts#v1.4.0"
}
```

Pin a tag (not a moving branch) for reproducible installs. The package is not on npm yet.

### Renamed from bullet-ts

This repository was `bhirbec/bullet-ts` until v1.3.0. GitHub redirects the old URL, so
`github:bhirbec/bullet-ts#v1.3.0` and older pins keep installing, under the `bullet-ts` name. To
move, change the dependency to `"ammo-ts": "github:bhirbec/ammo-ts#v1.4.0"` and the imports from
`'bullet-ts'` to `'ammo-ts'`; the API, the WASM and the runtime are the same.

## What's in `ammo/`

| File | Source | Role |
|------|--------|------|
| `index.js` | generated (`gen-entry.js`) | runtime ESM entry — bootstraps WASM, re-exports the namespace as values |
| `index.d.ts` | generated (`gen-entry.js`) | type entry — each name re-exported as a value **and** a type |
| `ammo.wasm.js` | upstream + `patch-wasm.js` | emscripten loader (patched to be a clean ESM default export) |
| `ammo.wasm.wasm` | upstream | the WASM binary |
| `ammo.d.ts` | generated (`webidl-dts-gen`) | the namespace declarations |
| `ammo.idl` | upstream | WebIDL source the `.d.ts` is generated from |
| `ambient/ammo.d.ts` | generated | ambient/global variant of the types |

(The internal files keep their `ammo.*` names — they're the upstream ammo.js build artifacts; the
package itself is `ammo-ts`.)

### Engine glue baked in

`index.js` patches `setEntityId(id)` / `getEntityId()` onto `btCollisionShape` and
`btPairCachingGhostObject` prototypes. This lets a host engine map a collision/raycast hit back to
its own entity. (Bullet's native `setUserPointer` was tried and proved unreliable, so a dedicated
prototype slot is used instead.) This is the one host-specific concession that keeps the package
self-contained for its consumer.

### Contact callbacks

`setContactAddedCallback`, `setContactProcessedCallback` and `setContactDestroyedCallback` take a
function pointer, which `addFunction(fn, signature)` makes from a JS function (the added callback's
signature is `'iiiiiiii'`). A slot in the WASM function table cannot be given back, so make each
callback once. The callback is global to the WASM instance and runs only for bodies flagged
`CF_CUSTOM_MATERIAL_CALLBACK` (8).

What it is for: Bullet 2.82 (the version ammo.js builds) collides a sphere over one triangle with its
neighbour's shared edge too, at a normal tilted from the ground's, so a ball landing or rolling on a
flat mesh is thrown sideways or hops; `test/internal-edges.test.js` measures it, and shows a callback
that puts those contacts under the ball's centre giving a plane's result. Bullet's own remedy,
`btAdjustInternalEdgeContacts`, is not in ammo.js's bindings.

## Tests

```bash
npm test            # node --test: the internal-edge contact on two flat triangles, with and without a callback
```

## Updating / refreshing the build

The committed `ammo/` artifacts are the known-good build. To refresh from upstream:

```bash
yarn install        # webidl-dts-gen (dev dependency)
yarn build          # download + patch:wasm + generate (d.ts + entry)
```

`yarn build` runs:
1. `download` — fetch `ammo.idl`, `ammo.wasm.js`, `ammo.wasm.wasm` from kripken/ammo.js (`curl -fL`,
   so HTTP errors fail loudly).
2. `patch:wasm` — strip the `this.Ammo = …` global-attach line (throws ESM strict-mode) and append
   `export default Ammo;`. Asserts exactly one match so an upstream footer change fails loudly.
3. `generate` — regenerate `ammo.d.ts` + `ambient/ammo.d.ts` (`webidl-dts-gen`) and the
   `index.js` / `index.d.ts` entry (`gen-entry.js`).

After refreshing, **review the diff and re-test in the consumer** — a newer upstream may change the
WASM binary or the generated type surface (e.g. enum representation). Then commit, push, and tag a
new version; consumers bump their `#<tag>` ref.

> Note: a fresh `yarn generate` may not reproduce the committed `.d.ts` byte-for-byte if the
> installed `webidl-dts-gen` differs from the version that produced it. The committed artifacts are
> the source of truth for consumers.

## Manual IDL adjustments

If regenerating from a fresh upstream `ammo.idl`, these historical tweaks may be needed (see the
upstream project): add `void setValue(float x, float y, float z);` to `btVector4`, and make
`btDbvtBroadphase` derive from `btBroadphaseInterface`.

## References

- https://github.com/bulletphysics/bullet3 (Bullet Physics)
- https://github.com/kripken/ammo.js (Bullet → WASM)
- https://github.com/giniedp/ammojs-typed (type-generation approach this builds on)
