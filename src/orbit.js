// SPDX-License-Identifier: AGPL-3.0-or-later
// Rotating the view around a chosen pivot point (e.g. the point under the mouse) instead of the view centre.
import * as THREE from 'three'

const _q = new THREE.Quaternion()
const _qYaw = new THREE.Quaternion()
const _qPitch = new THREE.Quaternion()
const _right = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _off = new THREE.Vector3()
const _after = new THREE.Vector3()

/**
 * Rotates the camera and its target around `pivot`: `yaw` around the camera's up axis (world Z), `pitch` around the
 * camera's right axis. The pivot keeps its place on the screen, and the horizon stays level. A pitch that would
 * turn the view over the pole (looking straight up or down) is ignored.
 *
 * @param {THREE.PerspectiveCamera} camera must look at `target` (camera.lookAt) with camera.up set
 * @param {THREE.Vector3} target the point the camera looks at (changed)
 * @param {THREE.Vector3} pivot the fixed point
 * @param {number} yaw radians, positive = counter-clockwise seen from above
 * @param {number} pitch radians, positive = the camera moves up
 */
export function rotateAbout(camera, target, pivot, yaw, pitch) {
	const up = camera.up
	_dir.subVectors(target, camera.position).normalize() // looking direction
	_right.crossVectors(_dir, up).normalize()
	_qYaw.setFromAxisAngle(up, yaw)
	// Yaw first, then pitch around the right axis the yaw has left
	_right.applyQuaternion(_qYaw)
	_qPitch.setFromAxisAngle(_right, -pitch) // about "right", a positive angle lowers the camera
	// Would the pitch turn the view over the pole? Check the looking direction after both rotations.
	_after.copy(_dir).applyQuaternion(_qYaw).applyQuaternion(_qPitch)
	if (Math.abs(_after.dot(up)) >= 0.9995) _qPitch.identity()
	_q.copy(_qPitch).multiply(_qYaw)
	for (const p of [camera.position, target]) {
		_off.subVectors(p, pivot).applyQuaternion(_q)
		p.copy(pivot).add(_off)
	}
	camera.lookAt(target)
}
