// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { rotateAbout } from '../src/orbit.js'

function setup() {
	const camera = new THREE.PerspectiveCamera(40, 1.5, 0.1, 1000)
	camera.up.set(0, 0, 1)
	camera.position.set(100, -100, 80)
	const target = new THREE.Vector3(0, 0, 10)
	camera.lookAt(target)
	camera.updateMatrixWorld()
	camera.updateProjectionMatrix()
	return { camera, target }
}
const screen = (camera, p) => {
	camera.updateMatrixWorld()
	return p.clone().project(camera)
}

describe('rotateAbout', () => {
	it('keeps the pivot where it is on the screen (that is what rotating around the mouse position means)', () => {
		const { camera, target } = setup()
		const pivot = new THREE.Vector3(20, 15, 30) // not the view centre
		const before = screen(camera, pivot)
		rotateAbout(camera, target, pivot, 0.7, 0.3)
		const after = screen(camera, pivot)
		expect(after.x).toBeCloseTo(before.x, 6)
		expect(after.y).toBeCloseTo(before.y, 6)
		expect(after.z).toBeCloseTo(before.z, 6)
	})

	it('rotates around the view centre when the pivot is the target', () => {
		const { camera, target } = setup()
		const distance = camera.position.distanceTo(target)
		const t0 = target.clone()
		rotateAbout(camera, target, t0, 1.1, -0.2)
		expect(target.distanceTo(t0)).toBeCloseTo(0, 9)
		expect(camera.position.distanceTo(target)).toBeCloseTo(distance, 9)
	})

	it('keeps the horizon level', () => {
		const { camera, target } = setup()
		rotateAbout(camera, target, new THREE.Vector3(5, 5, 5), 0.9, 0.4)
		const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
		expect(right.z).toBeCloseTo(0, 9)
	})

	it('yaw turns around world Z, pitch lifts the camera', () => {
		const { camera, target } = setup()
		const z0 = camera.position.z
		rotateAbout(camera, target, target.clone(), 0, 0.3)
		expect(camera.position.z).toBeGreaterThan(z0)
		const { camera: c2, target: t2 } = setup()
		rotateAbout(c2, t2, t2.clone(), 0.5, 0)
		expect(c2.position.z).toBeCloseTo(80, 9)
		expect(Math.atan2(c2.position.y, c2.position.x)).toBeGreaterThan(Math.atan2(-100, 100)) // counter-clockwise seen from above
	})

	it('does not flip over the pole', () => {
		const { camera, target } = setup()
		for (let i = 0; i < 50; i++) rotateAbout(camera, target, target.clone(), 0, 0.2)
		const dir = target.clone().sub(camera.position).normalize()
		expect(Math.abs(dir.z)).toBeLessThan(0.9996)
		expect(camera.position.z).toBeGreaterThan(target.z) // still above, not turned over
	})
})
