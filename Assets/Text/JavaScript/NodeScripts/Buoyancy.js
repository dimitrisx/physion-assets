/**
 * Turns a body into water: bodies inside it are lifted by how much of them is under the surface
 * (Archimedes' principle) and slowed by drag. Light bodies float high, bodies as dense as the water
 * hover, heavier ones sink. Much cheaper than LiquidFun particles, so it suits large water areas
 * and many bodies.
 *
 * Parameters:
 * - fluidDensity: The water's density, in kg/m². A body with the same density floats fully under
 *   the surface; one half as dense floats half out of it. (default: 1)
 * - linearDrag: How strongly the water slows bodies down, per second. (default: 1)
 * - angularDrag: How strongly the water slows bodies' turning, per second. (default: 1)
 * - flowVelocity: A current, in m/s: the drag pulls bodies toward this velocity rather than toward
 *   rest. (default: { x: 0, y: 0 })
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs are affected,
 *   for example { "boat": true }. {} affects every body. (default: {})
 *
 * The surface is the top of this node's bounding box, and how deep a body is comes from its own
 * bounding box, so the lift is exact for upright boxes and close for other shapes. Lift follows the
 * scene's gravity and each body's gravityScale.
 *
 * Requirements: Must be attached to a BodyNode, normally a static sensor rectangle. Only dynamic
 * bodies with a density above 0 are affected.
 */
class Buoyancy {

	static PD_fluidDensity = { path: "fluidDensity", defaultValue: 1, min: 0, step: 0.1, description: "Density of the water.\nBodies lighter than this float." };
	static PD_linearDrag = { path: "linearDrag", defaultValue: 1, min: 0, step: 0.1, description: "How strongly the water slows bodies, per second." };
	static PD_angularDrag = { path: "angularDrag", defaultValue: 1, min: 0, step: 0.1, description: "How strongly the water slows turning, per second." };
	static PD_flowVelocity = { path: "flowVelocity", defaultValue: { x: 0, y: 0 }, description: "A current, in m/s, that the drag pulls bodies toward." };
	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs are affected.\n{} = every body." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("Buoyancy can only be attached to a BodyNode");
			return;
		}

		this.fluidDensity = Buoyancy.PD_fluidDensity.defaultValue;
		this.linearDrag = Buoyancy.PD_linearDrag.defaultValue;
		this.angularDrag = Buoyancy.PD_angularDrag.defaultValue;
		this.flowVelocity = Buoyancy.PD_flowVelocity.defaultValue;
		this.userDataFilter = Buoyancy.PD_userDataFilter.defaultValue;

		this.contactCounts = new Map(); // BodyNode -> touching fixture pairs
	}

	update(delta) {
		if (!this.node || this.contactCounts.size === 0) {
			return;
		}
		const scene = this.node.findSceneNode();
		if (!scene) {
			return;
		}

		const water = this.node.getSceneBoundingRect();
		const surface = water.y + water.height;
		const flow = this.flowVelocity || {};

		for (const [body, count] of this.contactCounts) {
			if (count <= 0 || !body.parent) {
				this.contactCounts.delete(body);
				continue;
			}
			if (body.bodyType !== "dynamic" || !body.body || !(body.density > 0) || !this.matchesFilter(body)) {
				continue;
			}

			// A body later in the scene tree hasn't synced its graphics from this step yet, so its box is a
			// step behind; lift from last step's depth pumps energy into the bobbing until bodies leap out
			const box = body.getSceneBoundingRect();
			const bottom = box.y + body.body.GetPosition().get_y() - body.getScenePosition().y;
			const submerged = box.height > 0 ? Math.max(0, Math.min(1, (surface - bottom) / box.height)) : 1;
			if (submerged === 0) {
				continue;
			}

			const mass = body.mass ?? 0;
			const area = mass / body.density;
			const lift = -this.fluidDensity * area * submerged * body.gravityScale;
			const drag = this.linearDrag * mass * submerged;
			body.applyForce({
				x: lift * scene.gravityX - drag * (body.linearVelocityX - (flow.x || 0)),
				y: lift * scene.gravityY - drag * (body.linearVelocityY - (flow.y || 0)),
			});

			const inertia = body.body.GetInertia() - body.body.GetMass() * body.body.GetLocalCenter().LengthSquared();
			body.body.ApplyTorque(-this.angularDrag * inertia * submerged * body.angularVelocity, true);
		}
	}

	// BeginContact and EndContact come in pairs, so counting them tracks the overlap per body
	onBeginContact(other, contact) {
		if (other) {
			this.contactCounts.set(other, (this.contactCounts.get(other) || 0) + 1);
		}
	}

	onEndContact(other, contact) {
		const count = this.contactCounts.get(other);
		if (count) {
			this.contactCounts.set(other, count - 1);
		}
	}

	// ---
	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}
}
