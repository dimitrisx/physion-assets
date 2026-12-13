/**
 * Turns a node to face something: another node, the mouse pointer, or the direction the node itself
 * is moving in. Use it for eyes that follow a ball, a cannon that tracks a target, or an arrow that
 * points where it flies.
 *
 * Parameters:
 * - target: What to face: a Named node, the Pointer, or its own Velocity. (default: Named node)
 * - targetName: The name of the node to face when target is Named node. (default: "")
 * - maxTurnRate: The fastest the node may turn, in degrees per second. 0 turns it at once.
 *   (default: 180)
 * - angleOffset: Which side of the node faces the target, as an angle from its local x axis, in
 *   degrees: 0 for a node drawn pointing right, 90 for one drawn pointing up. (default: 0)
 *
 * Dynamic and kinematic bodies are turned through their angular velocity, so they keep behaving
 * physically; other nodes have their angle set directly. A body turned this way can't be spun by
 * collisions, since its angular velocity is set on every step.
 */
class LookAt {

	static PD_target = {
		path: "target",
		defaultValue: "named",
		editor: "Select",
		selectOptions: [
			{ value: "named", label: "Named node" },
			{ value: "pointer", label: "Pointer" },
			{ value: "velocity", label: "Velocity" },
		],
	};
	static PD_targetName = { path: "targetName", defaultValue: "", description: "Name of the node to face." };
	static PD_maxTurnRate = { path: "maxTurnRate", defaultValue: 180, min: 0, step: 30, description: "Fastest turning speed, in degrees per second.\n0 = turn at once." };
	static PD_angleOffset = { path: "angleOffset", defaultValue: 0, step: 15, description: "Which side faces the target, in degrees from the local x axis.\n0 = right, 90 = up." };

	static MIN_SPEED = 0.05; // m/s; below this a body's direction of travel is noise, so it holds its angle

	constructor(node) {
		this.node = node;
		this.target = LookAt.PD_target.defaultValue;
		this.targetName = LookAt.PD_targetName.defaultValue;
		this.maxTurnRate = LookAt.PD_maxTurnRate.defaultValue;
		this.angleOffset = LookAt.PD_angleOffset.defaultValue;
		this.warned = false;
	}

	update(delta) {
		const node = this.node;
		if (!node || !node.parent || delta <= 0) {
			return;
		}

		const heading = this.getHeading();
		if (heading === undefined) {
			return;
		}

		const dt = delta / 1000;
		const diff = LookAt.normalize(heading - this.angleOffset - node.angle);
		const maxStep = this.maxTurnRate > 0 ? this.maxTurnRate * dt : Infinity;
		const turn = Math.max(-maxStep, Math.min(maxStep, diff));

		const isMovingBody = node instanceof physion.BodyNode && node.bodyType !== "static" && node.body;
		if (isMovingBody) {
			node.angularVelocity = turn * Math.PI / 180 / dt;
		} else {
			node.angle += turn;
		}
	}

	// ---
	// The direction to face, in degrees
	getHeading() {
		const node = this.node;
		if (this.target === "velocity") {
			const vx = node.linearVelocityX ?? 0;
			const vy = node.linearVelocityY ?? 0;
			return Math.hypot(vx, vy) < LookAt.MIN_SPEED ? undefined : Math.atan2(vy, vx) * 180 / Math.PI;
		}

		const scene = node.findSceneNode();
		if (!scene) {
			return undefined;
		}

		let point;
		if (this.target === "pointer") {
			point = physion.utils.getPointerLocalPosition(scene);
		} else {
			const other = this.targetName ? scene.getDescendants().find((n) => n.name === this.targetName) : undefined;
			if (!other) {
				if (!this.warned) {
					this.warned = true;
					console.warn(`LookAt: no node named "${this.targetName}"`);
				}
				return undefined;
			}
			point = other.getScenePosition();
		}

		const position = node.getScenePosition();
		if (!point || (point.x === position.x && point.y === position.y)) {
			return undefined;
		}
		return Math.atan2(point.y - position.y, point.x - position.x) * 180 / Math.PI;
	}

	static normalize(degrees) {
		return ((degrees % 360) + 540) % 360 - 180;
	}
}
