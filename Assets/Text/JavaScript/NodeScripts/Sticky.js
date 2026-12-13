/**
 * Makes a body sticky: bodies that hit it get welded to it where they touch, like flies on flypaper
 * or darts in a board. Optionally they only stick when they hit hard enough, and tear off again
 * when pulled too hard.
 *
 * Parameters:
 * - minImpactSpeed: Only bodies hitting at least this fast stick, in m/s. 0 = any touch.
 *   (default: 0)
 * - maxStuck: The most bodies that can be stuck at once. 0 = no limit. (default: 0)
 * - breakForce: A stuck body tears off when its weld is pulled with more than this force, in
 *   newtons. The step a body sticks in doesn't count, since stopping the body pulls hard on the
 *   weld. 0 = never. (default: 0)
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs stick, for
 *   example { "dart": true }. {} lets every body stick. (default: {})
 *
 * Each stuck body is held by a WeldJointNode that this script adds to the scene; the welds are
 * listed in userData.stickyWelds, so Undo removes them along with everything else from the run.
 * Static and kinematic bodies never stick, since Box2D doesn't report their contacts with a static
 * or kinematic sticky body anyway.
 *
 * Requirements: Must be attached to a BodyNode.
 */
class Sticky {

	static PD_minImpactSpeed = { path: "minImpactSpeed", defaultValue: 0, min: 0, step: 0.5, description: "Only bodies hitting at least this fast stick, in m/s.\n0 = any touch." };
	static PD_maxStuck = { path: "maxStuck", defaultValue: 0, min: 0, step: 1, description: "Most bodies stuck at once.\n0 = no limit." };
	static PD_breakForce = { path: "breakForce", defaultValue: 0, min: 0, step: 10, description: "A stuck body tears off above this force, in newtons.\n0 = never." };
	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs stick.\n{} = every body." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("Sticky can only be attached to a BodyNode");
			return;
		}

		this.minImpactSpeed = Sticky.PD_minImpactSpeed.defaultValue;
		this.maxStuck = Sticky.PD_maxStuck.defaultValue;
		this.breakForce = Sticky.PD_breakForce.defaultValue;
		this.userDataFilter = Sticky.PD_userDataFilter.defaultValue;

		this.hits = new Map(); // BodyNode -> the weld's anchors and angle, from the last physics step
		this.fresh = new Set(); // ids of the welds made in the last update
	}

	update(delta) {
		const node = this.node;
		const scene = node?.findSceneNode();
		if (!scene || delta <= 0) {
			return;
		}

		// The welds that still exist, minus the ones pulled apart in the last step
		let welds = (node.userData?.stickyWelds || []).filter((w) => {
			const joint = scene.findDescendantById(w.joint);
			if (!joint || !joint.parent) {
				return false;
			}
			// A new weld's first step also stops the body, which pulls on it far harder than the body's
			// weight; counting that tore every weld off at once
			if (this.breakForce > 0 && !this.fresh.has(w.joint)) {
				const f = joint.getReactionForce(1000 / delta);
				if (Math.hypot(f.x, f.y) > this.breakForce) {
					joint.parent.removeChild(joint);
					return false;
				}
			}
			return true;
		});
		this.fresh.clear();

		for (const [body, hit] of this.hits) {
			const full = this.maxStuck > 0 && welds.length >= this.maxStuck;
			if (full || !body.parent || body === node || body.bodyType !== "dynamic" || !this.matchesFilter(body) || welds.some((w) => w.body === body.id)) {
				continue;
			}
			const joint = new physion.WeldJointNode(node.id, body.id, hit.anchorA, hit.anchorB, hit.referenceAngle);
			joint.name = "stickyWeld";
			scene.addChild(joint);
			this.fresh.add(joint.id);
			welds = [...welds, { joint: joint.id, body: body.id }];
		}
		this.hits.clear();

		if (JSON.stringify(welds) !== JSON.stringify(node.userData?.stickyWelds || [])) {
			node.userData = { ...node.userData, stickyWelds: welds };
		}
	}

	// Joints can't be created while Box2D is stepping, so hits are welded in update()
	onBeginContact(other, contact) {
		if (!other || !contact.IsTouching() || this.hits.has(other)) {
			return;
		}
		const speed = Math.hypot(other.linearVelocityX - this.node.linearVelocityX, other.linearVelocityY - this.node.linearVelocityY);
		if (speed < this.minImpactSpeed) {
			return;
		}
		const manifold = physion.utils.getContactWorldManifold(contact);
		const point = manifold.points[0];
		if (!point || !this.node.body || !other.body) {
			return;
		}
		// Taken from Box2D now, while the bodies are where they touch. By update() they have moved on,
		// and a node later in the scene tree still reports where it was a step earlier.
		const a = this.node.body.GetAngle();
		const b = other.body.GetAngle();
		this.hits.set(other, {
			anchorA: Sticky.toLocal(this.node.body, point),
			anchorB: Sticky.toLocal(other.body, point),
			referenceAngle: (b - a) * 180 / Math.PI,
		});
	}

	// ---
	static toLocal(b2body, point) {
		const position = b2body.GetPosition();
		const a = -b2body.GetAngle();
		const dx = point.x - position.get_x();
		const dy = point.y - position.get_y();
		return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
	}

	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}
}
