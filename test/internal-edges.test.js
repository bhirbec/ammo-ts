// Bullet 2.82's sphere-vs-triangle-mesh contact at an internal edge, and a contact-added callback that
// corrects it. A sphere over one triangle also collides with the shared edge of its neighbour, at a normal
// tilted from the ground's (SphereTriangleDetector takes centre − nearest edge point), so a ball landing or
// rolling across a perfectly flat mesh is thrown sideways or made to hop. A plane never does that.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The Emscripten loader finds its Node path through CommonJS globals, which an ES module lacks.
Object.assign(globalThis, { require: createRequire(import.meta.url), __dirname: fileURLToPath(new URL('../ammo/', import.meta.url)) });
const bullet = await import('../ammo/index.js');

const STEP = 1 / 240;
const R = 0.12;
const CF_CUSTOM_MATERIAL_CALLBACK = 8;
const v3 = (x, y, z) => new bullet.btVector3(x, y, z);

/** A 4 m square of flat ground at y = 0, as 2 × 2 cells split along their diagonals, or a plane. */
function groundShape(kind) {
  if (kind === 'plane') return new bullet.btStaticPlaneShape(v3(0, 1, 0), 0);
  const mesh = new bullet.btTriangleMesh();
  for (let r = 0; r < 2; r += 1)
    for (let c = 0; c < 2; c += 1) {
      const [x0, z0, x1, z1] = [c * 2, r * 2, c * 2 + 2, r * 2 + 2];
      mesh.addTriangle(v3(x0, 0, z0), v3(x0, 0, z1), v3(x1, 0, z0));
      mesh.addTriangle(v3(x1, 0, z0), v3(x0, 0, z1), v3(x1, 0, z1));
    }
  return new bullet.btBvhTriangleMeshShape(mesh, true, true);
}

/** One world with that ground and a ball, set off as given; the ball's path. Everything native is freed after: the WASM heap is fixed. */
function simulate(kind, { at, velocity, spin = [0, 0, 0], seconds, correct = false }) {
  const owned = [];
  const own = (x) => (owned.push(x), x);
  const config = own(new bullet.btDefaultCollisionConfiguration());
  const dispatcher = own(new bullet.btCollisionDispatcher(config));
  const broadphase = own(new bullet.btDbvtBroadphase());
  const solver = own(new bullet.btSequentialImpulseConstraintSolver());
  const world = new bullet.btDiscreteDynamicsWorld(dispatcher, broadphase, solver, config);
  world.setGravity(v3(0, -10, 0));
  const body = (mass, shape, origin) => {
    own(shape);
    const t = new bullet.btTransform();
    t.setIdentity();
    t.setOrigin(origin);
    const inertia = v3(0, 0, 0);
    if (mass) shape.calculateLocalInertia(mass, inertia);
    const info = new bullet.btRigidBodyConstructionInfo(mass, own(new bullet.btDefaultMotionState(t)), shape, inertia);
    const b = new bullet.btRigidBody(info);
    bullet.destroy(info);
    world.addRigidBody(b);
    return b;
  };
  const ground = body(0, groundShape(kind), v3(0, 0, 0));
  ground.setRestitution(1);
  ground.setFriction(1);
  if (correct) {
    ground.setCollisionFlags(ground.getCollisionFlags() | CF_CUSTOM_MATERIAL_CALLBACK);
    groundPtr = bullet.getPointer(ground);
    world.setContactAddedCallback(underCentre);
  }
  const ball = body(0.046, new bullet.btSphereShape(R), v3(...at));
  ball.setRestitution(0.25);
  ball.setFriction(0.8);
  ball.setActivationState(4);
  ball.setLinearVelocity(v3(...velocity));
  ball.setAngularVelocity(v3(...spin));
  const path = [];
  for (let i = 0; i < seconds / STEP; i += 1) {
    world.stepSimulation(STEP, 0, STEP);
    const p = ball.getWorldTransform().getOrigin();
    const v = ball.getLinearVelocity();
    path.push({ y: p.y(), v: [v.x(), v.y(), v.z()] });
  }
  // gContactAddedCallback is global to the WASM instance: leave it unset for the next world.
  if (correct) world.setContactAddedCallback(0);
  for (const b of [ball, ground]) {
    world.removeRigidBody(b);
    bullet.destroy(b);
  }
  bullet.destroy(world);
  for (const x of owned.reverse()) bullet.destroy(x);
  return path;
}

/** Heading +z at (0, −16, 20) m/s, touching down 3 cm short of the first cell's diagonal; its velocity 0.15 s on. */
const landing = (kind, correct) => simulate(kind, { at: [0.979, R + 0.7625, -0.021], velocity: [0, -15.5, 20], seconds: 0.15, correct }).at(-1).v;

/** Rolling along +x at 8 m/s across both cells' diagonals and the grid line between them, from z = `z`; its highest hop. */
const roll = (kind, z, correct) =>
  Math.max(...simulate(kind, { at: [0.2, R, z], velocity: [8, 0, 0], spin: [0, 0, -8 / R], seconds: 0.4, correct }).map((s) => s.y - R));

const offsets = Array.from({ length: 21 }, (_, i) => 0.9 + i * 0.01);

/**
 * The correction a contact-added callback can make on this flat ground: the normal straight up, both
 * points under the ball's centre. Made once: the WASM function table has no way to release a slot.
 */
let groundPtr = 0;
const underCentre = bullet.addFunction((cpPtr, wrap0, _part0, _index0, wrap1) => {
  const cp = bullet.wrapPointer(cpPtr, bullet.btManifoldPoint);
  const groundIsA = bullet.getPointer(bullet.wrapPointer(wrap0, bullet.btCollisionObjectWrapper).getCollisionObject()) === groundPtr;
  const transform = bullet.wrapPointer(groundIsA ? wrap1 : wrap0, bullet.btCollisionObjectWrapper).getWorldTransform();
  const centre = transform.getOrigin();
  const [x, y, z] = [centre.x(), centre.y(), centre.z()];
  // Bullet re-reads each point from its body-local copy, so the ball's must be (0, −R, 0) turned back by the ball's rotation.
  const q = transform.getRotation();
  const [qx, qy, qz, qw] = [-q.x(), -q.y(), -q.z(), q.w()];
  const t = [2 * qz * R, 0, -2 * qx * R];
  const down = v3(qw * t[0] + qy * t[2], -R + qz * t[0] - qx * t[2], qw * t[2] - qy * t[0]);
  const onBall = v3(x, y - R, z);
  const onGround = v3(x, 0, z);
  // The normal points from B to A.
  cp.set_m_normalWorldOnB(v3(0, groundIsA ? -1 : 1, 0));
  cp.set_m_positionWorldOnA(groundIsA ? onGround : onBall);
  cp.set_m_positionWorldOnB(groundIsA ? onBall : onGround);
  cp.set_m_localPointA(groundIsA ? onGround : down);
  cp.set_m_localPointB(groundIsA ? down : onGround);
  return false;
}, 'iiiiiiii');

test('a ball landing beside the shared edge of two flat triangles is thrown sideways; on a plane it is not', () => {
  const [mesh, plane] = [landing('mesh'), landing('plane')];
  // Measured: −4.26 m/s across a floor with no slope (native Bullet 2.82 gives the same numbers).
  assert.ok(mesh[0] < -2, `sideways ${mesh[0]}`);
  assert.ok(Math.abs(plane[0]) < 1e-6, `sideways ${plane[0]}`);
});

test('a ball rolling across flat triangles hops at their edges; on a plane it does not', () => {
  const [mesh, plane] = [Math.max(...offsets.map((z) => roll('mesh', z))), Math.max(...offsets.map((z) => roll('plane', z)))];
  assert.ok(mesh > 0.02, `hop ${mesh}`);
  assert.ok(plane < 1e-4, `hop ${plane}`);
});

test('addFunction installs a contact-added callback, and correcting the edge contacts there gives the plane: no sideways kick, no hop', () => {
  const kick = landing('mesh', true)[0];
  const hop = Math.max(...offsets.map((z) => roll('mesh', z, true)));
  assert.ok(Math.abs(kick) < 1e-3, `sideways ${kick}`);
  assert.ok(hop < 1e-3, `hop ${hop}`);
});
