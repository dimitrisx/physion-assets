/**
 * Turns a body into a zone of steady push: wind, an updraft over a fan, a current, or a magnet
 * strip. Every body inside gets the same push in one direction, optionally with gusts.
 *
 * Parameters:
 * - direction: Which way the push goes, in degrees: 0 is right, 90 is up, 180 is left, 270 is
 *   down. (default: 90)
 * - strength: How strong the push is: an acceleration in m/s² when massProportional is on, a force
 *   in newtons when it is off. For reference, gravity is 9.8 m/s². (default: 15)
 * - massProportional: On, every body speeds up the same whatever its mass (like gravity); off,
 *   light bodies are pushed harder than heavy ones (like wind on sails). (default: true)
 * - gustStrength: How much the strength varies over time, from 0 (steady) to 1 (from nothing to
 *   double). (default: 0)
 * - gustPeriodMs: About how long a gust lasts, in milliseconds. (default: 2000)
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs are pushed,
 *   for example { "balloon": true }. {} pushes every body. (default: {})
 *
 * The gusts follow the zone's own clock, kept in userData.forceZoneTime, so Undo rewinds them and a
 * replay blows the same way.
 *
 * Requirements: Must be attached to a BodyNode, normally a static sensor. Only dynamic bodies are
 * pushed.
 */
class ForceZone {

	static PD_direction = { path: "direction", defaultValue: 90, step: 15, description: "Direction of the push, in degrees.\n0 = right, 90 = up." };
	static PD_strength = { path: "strength", defaultValue: 15, min: 0, step: 1, description: "m/s² with massProportional on, newtons with it off.\nGravity is 9.8 m/s²." };
	static PD_massProportional = { path: "massProportional", defaultValue: true, description: "On = every body speeds up the same, like gravity.\nOff = light bodies are pushed harder, like wind." };
	static PD_gustStrength = { path: "gustStrength", defaultValue: 0, min: 0, max: 1, step: 0.1, description: "How much the push varies.\n0 = steady, 1 = from nothing to double." };
	static PD_gustPeriodMs = { path: "gustPeriodMs", defaultValue: 2000, min: 100, step: 100, description: "About how long a gust lasts, in milliseconds." };
	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs are pushed.\n{} = every body." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("ForceZone can only be attached to a BodyNode");
			return;
		}

		this.direction = ForceZone.PD_direction.defaultValue;
		this.strength = ForceZone.PD_strength.defaultValue;
		this.massProportional = ForceZone.PD_massProportional.defaultValue;
		this.gustStrength = ForceZone.PD_gustStrength.defaultValue;
		this.gustPeriodMs = ForceZone.PD_gustPeriodMs.defaultValue;
		this.userDataFilter = ForceZone.PD_userDataFilter.defaultValue;

		this.contactCounts = new Map(); // BodyNode -> touching fixture pairs
	}

	update(delta) {
		if (!this.node) {
			return;
		}

		const time = (this.node.userData?.forceZoneTime || 0) + delta;
		if (this.gustStrength > 0) {
			this.node.userData = { ...this.node.userData, forceZoneTime: time };
		}

		if (this.contactCounts.size === 0) {
			return;
		}

		const strength = this.strength * (1 + this.gustStrength * this.gust(time));
		const a = this.direction * Math.PI / 180;
		for (const [body, count] of this.contactCounts) {
			if (count <= 0 || !body.parent) {
				this.contactCounts.delete(body);
				continue;
			}
			if (body.bodyType !== "dynamic" || !this.matchesFilter(body)) {
				continue;
			}
			const f = strength * (this.massProportional ? (body.mass ?? 0) : 1);
			body.applyForce({ x: Math.cos(a) * f, y: Math.sin(a) * f });
		}
	}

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
	// A smooth wobble between -1 and 1: two sine waves whose periods don't line up, so it never
	// visibly repeats
	gust(timeMs) {
		const phase = 2 * Math.PI * timeMs / this.gustPeriodMs;
		return 0.6 * Math.sin(phase) + 0.4 * Math.sin(phase * 2.31 + 1.7);
	}

	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}
}
