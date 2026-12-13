/**
 * Turns a body into a portal: a body that touches it reappears at another node, its exit. For a
 * two-way pair, give both portals a Teleporter pointing at each other; for a one-way portal, only
 * the entrance needs one.
 *
 * Parameters:
 * - targetName: The name of the exit node. (default: "")
 * - preserveVelocity: Keep the body's speed through the portal. Off, it arrives at rest.
 *   (default: true)
 * - rotateVelocity: Turn the body and its velocity by the angle between the two portals, so a body
 *   going into a portal on a wall can come out of one on the floor heading up. With both portals at
 *   the same angle, the body keeps its direction. (default: true)
 * - exitOffset: Where the body appears relative to the exit's center, in the exit's own frame, in
 *   meters. (default: { x: 0, y: 0 })
 * - cooldownMs: After arriving, the body can't use the exit portal for this long, so it doesn't
 *   bounce straight back through a two-way pair. (default: 500)
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs use the
 *   portal, for example { "player": true }. {} lets every body through. (default: {})
 *
 * The cooldowns are kept in the exit's userData.teleportArrivals, so Undo rewinds them.
 *
 * Requirements: Must be attached to a BodyNode, usually a static sensor so bodies pass into it.
 * Box2D doesn't report contacts between two non-dynamic bodies, so only dynamic bodies teleport.
 */
class Teleporter {

	static PD_targetName = { path: "targetName", defaultValue: "", description: "Name of the exit node." };
	static PD_preserveVelocity = { path: "preserveVelocity", defaultValue: true, description: "Keep the body's speed.\nOff = it arrives at rest." };
	static PD_rotateVelocity = { path: "rotateVelocity", defaultValue: true, description: "Turn the body and its velocity by the angle between the portals." };
	static PD_exitOffset = { path: "exitOffset", defaultValue: { x: 0, y: 0 }, description: "Where the body appears, relative to the exit's center, in the exit's frame." };
	static PD_cooldownMs = { path: "cooldownMs", defaultValue: 500, min: 0, step: 100, description: "How long an arriving body can't use the exit portal, in milliseconds." };
	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs teleport.\n{} = every body." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("Teleporter can only be attached to a BodyNode");
			return;
		}

		this.targetName = Teleporter.PD_targetName.defaultValue;
		this.preserveVelocity = Teleporter.PD_preserveVelocity.defaultValue;
		this.rotateVelocity = Teleporter.PD_rotateVelocity.defaultValue;
		this.exitOffset = Teleporter.PD_exitOffset.defaultValue;
		this.cooldownMs = Teleporter.PD_cooldownMs.defaultValue;
		this.userDataFilter = Teleporter.PD_userDataFilter.defaultValue;

		this.touched = new Set(); // bodies that touched this portal during the last physics step
		this.warned = false;
	}

	update(delta) {
		if (!this.node) {
			return;
		}

		// This portal's own cooldowns, for bodies that arrived here
		const arrivals = this.node.userData?.teleportArrivals;
		if (arrivals && Object.keys(arrivals).length > 0) {
			const left = {};
			for (const [id, ms] of Object.entries(arrivals)) {
				if (ms - delta > 0) left[id] = ms - delta;
			}
			this.node.userData = { ...this.node.userData, teleportArrivals: left };
		}

		if (this.touched.size === 0) {
			return;
		}
		const exit = this.resolveExit();
		const cooling = this.node.userData?.teleportArrivals || {};
		for (const body of this.touched) {
			if (exit && body.parent && body !== exit && !cooling[body.id] && this.matchesFilter(body)) {
				this.teleport(body, exit);
			}
		}
		this.touched.clear();
	}

	// Bodies can't be moved while Box2D is stepping, so they are moved in update()
	onBeginContact(other, contact) {
		if (other && other.bodyType === "dynamic") {
			this.touched.add(other);
		}
	}

	// ---
	teleport(body, exit) {
		const turn = this.rotateVelocity ? (exit.angle - this.node.angle) * Math.PI / 180 : 0;
		const rotate = (p) => ({ x: p.x * Math.cos(turn) - p.y * Math.sin(turn), y: p.x * Math.sin(turn) + p.y * Math.cos(turn) });

		const exitAngle = exit.angle * Math.PI / 180;
		const { x: ox = 0, y: oy = 0 } = this.exitOffset || {};
		body.x = exit.x + ox * Math.cos(exitAngle) - oy * Math.sin(exitAngle);
		body.y = exit.y + ox * Math.sin(exitAngle) + oy * Math.cos(exitAngle);
		body.angle += turn * 180 / Math.PI;

		const velocity = this.preserveVelocity ? rotate({ x: body.linearVelocityX, y: body.linearVelocityY }) : { x: 0, y: 0 };
		body.linearVelocityX = velocity.x;
		body.linearVelocityY = velocity.y;
		if (!this.preserveVelocity) {
			body.angularVelocity = 0;
		}

		if (this.cooldownMs > 0) {
			const arrivals = { ...exit.userData?.teleportArrivals, [body.id]: this.cooldownMs };
			exit.userData = { ...exit.userData, teleportArrivals: arrivals };
		}
	}

	resolveExit() {
		const scene = this.node.findSceneNode();
		const exit = this.targetName ? scene?.getDescendants().find((n) => n.name === this.targetName) : undefined;
		if (!exit && !this.warned) {
			this.warned = true;
			console.warn(`Teleporter: no exit node named "${this.targetName}"`);
		}
		return exit;
	}

	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}
}
