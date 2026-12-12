/**
 * Turns a body into a trigger zone: when a body enters it, a set of properties is applied to a
 * target, and when the body leaves, the target can be put back the way it was. One script covers
 * many setups, for example a water area that switches off gravity, a pressure plate that starts a
 * joint motor, a doorway that recolors whatever walks through it, or a checkpoint that turns on a
 * laser.
 *
 * The target is either the body that entered, this node, or every node with a given name. With
 * the Entering body target, each body is changed as it enters and changed back as it leaves. With
 * the other two, the enter action runs when the first matching body arrives and the exit action
 * runs once the last one has left, so a crowd standing on a plate counts as one press.
 *
 * Parameters:
 * - target: What the properties are applied to: the Entering body, This node, or a Named node.
 *   (default: Entering body)
 * - targetName: The name of the node(s) to change when target is Named node. Every node with this
 *   name is changed, wherever it is in the scene. (default: "")
 * - enterProps: The properties to set on the target when a body enters, for example
 *   { "gravityScale": 0 } or { "motorEnabled": true, "motorSpeed": 5 }. (default: { "alpha": 0.5 })
 * - onExit: What happens when the body leaves: Restore puts back the values enterProps changed,
 *   Apply exitProps sets exitProps instead, and Nothing keeps the changes. (default: Restore)
 * - exitProps: The properties to set on the target when onExit is Apply exitProps. (default: {})
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs set the zone
 *   off, for example { "player": true }. Values are compared strictly (===). An empty object lets
 *   every body in. (default: {})
 * - once: Fire the enter action only once and then stop reacting, so its changes stay for the
 *   rest of the run. The zone marks itself as fired with userData.zoneTriggerFired, so Undo
 *   re-arms it and a scene saved after it fired stays fired. Delete that key to re-arm it by
 *   hand. Two ZoneTriggers with once on the same node share that flag, so give each its own
 *   zone. (default: false)
 *
 * Requirements: Must be attached to a BodyNode. Make the node a sensor so bodies pass through the
 * zone, or leave it solid to get a plate that bodies rest on. Box2D doesn't report contacts
 * between two non-dynamic bodies, so a static or kinematic zone only notices dynamic bodies.
 *
 * Tips:
 * - Setting userData replaces the whole object, it isn't merged.
 * - A body that enterProps moves out of the zone (by changing x or y, or making it smaller) leaves
 *   the zone right away, which runs the exit action.
 */
class ZoneTrigger {

	static PD_target = {
		path: "target",
		defaultValue: "entering",
		editor: "Select",
		selectOptions: [
			{ value: "entering", label: "Entering body" },
			{ value: "self", label: "This node" },
			{ value: "named", label: "Named node" },
		],
		description: "What the properties are applied to.",
	};
	static PD_targetName = { path: "targetName", defaultValue: "", description: "Name of the node(s) to change when target is Named node." };
	static PD_enterProps = { path: "enterProps", defaultValue: { alpha: 0.5 }, description: "Properties set on the target when a body enters, e.g. { \"gravityScale\": 0 }." };
	static PD_onExit = {
		path: "onExit",
		defaultValue: "restore",
		editor: "Select",
		selectOptions: [
			{ value: "restore", label: "Restore" },
			{ value: "exitProps", label: "Apply exitProps" },
			{ value: "nothing", label: "Nothing" },
		],
		description: "What happens when the body leaves.\nRestore puts back the values enterProps changed.",
	};
	static PD_exitProps = { path: "exitProps", defaultValue: {}, description: "Properties set on the target when onExit is Apply exitProps." };
	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs set the zone off, e.g. { \"player\": true }.\n{} = every body." };
	static PD_once = { path: "once", defaultValue: false, description: "Fire the enter action once, then stop reacting so the changes stay." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("ZoneTrigger can only be attached to a BodyNode");
			return;
		}

		this.target = ZoneTrigger.PD_target.defaultValue;
		this.targetName = ZoneTrigger.PD_targetName.defaultValue;
		this.enterProps = ZoneTrigger.PD_enterProps.defaultValue;
		this.onExit = ZoneTrigger.PD_onExit.defaultValue;
		this.exitProps = ZoneTrigger.PD_exitProps.defaultValue;
		this.userDataFilter = ZoneTrigger.PD_userDataFilter.defaultValue;
		this.once = ZoneTrigger.PD_once.defaultValue;

		this.contactCounts = new Map(); // BodyNode -> touching fixture pairs
		this.inside = new Set(); // matching bodies inside the zone, as of the last update
		this.saved = new Map(); // changed node -> its values from before enterProps
	}

	update(delta) {
		if (!this.node) {
			return;
		}
		if (this.hasFired()) {
			this.contactCounts.clear();
			this.inside.clear();
			this.saved.clear();
			return;
		}

		// Contacts are counted during the physics step and acted on here, once per frame. Comparing
		// against the last frame means a body whose fixtures get rebuilt by enterProps (losing and
		// regaining its contacts within a step) doesn't count as leaving.
		const entered = [];
		const exited = [];
		const nowInside = new Set();

		for (const [body, count] of this.contactCounts) {
			if (count <= 0 || !body.parent) {
				this.contactCounts.delete(body);
				continue;
			}
			// The filter is only checked on the way in, so a body whose userData is changed by
			// enterProps doesn't flicker in and out.
			if (this.inside.has(body)) {
				nowInside.add(body);
			} else if (this.matchesFilter(body)) {
				nowInside.add(body);
				entered.push(body);
			}
		}
		for (const body of this.inside) {
			if (!nowInside.has(body)) {
				exited.push(body);
			}
		}

		const wasOccupied = this.inside.size > 0;
		this.inside = nowInside;

		if (this.target === "entering") {
			entered.forEach((body) => this.enter([body]));
			exited.forEach((body) => this.exit([body]));
		} else {
			const isOccupied = nowInside.size > 0;
			if (isOccupied && !wasOccupied) {
				this.enter(this.resolveTargets());
			} else if (!isOccupied && wasOccupied) {
				this.exit([...this.saved.keys()]);
			}
		}
	}

	// BeginContact and EndContact come in pairs, so counting them tracks the overlap per body,
	// including bodies made of several fixtures.
	onBeginContact(other, contact) {
		if (other && !this.hasFired()) {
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
	enter(targets) {
		for (const target of targets) {
			if (!this.saved.has(target)) {
				this.saved.set(target, this.capture(target, this.enterProps));
			}
			this.assign(target, this.enterProps);
		}

		// Set after enterProps, which may replace this node's userData
		if (this.once && targets.length > 0) {
			this.node.userData = { ...this.node.userData, zoneTriggerFired: true };
		}
	}

	// Kept in the node's userData rather than in the script, because Undo restores the nodes but
	// keeps the script instance: a flag on the instance would outlive a rewind.
	hasFired() {
		return this.once && this.node.userData?.zoneTriggerFired === true;
	}

	exit(targets) {
		for (const target of targets) {
			const original = this.saved.get(target);
			this.saved.delete(target);
			if (!target.parent) {
				continue;
			}

			if (this.onExit === "restore" && original) {
				this.assign(target, original);
			} else if (this.onExit === "exitProps") {
				this.assign(target, this.exitProps);
			}
		}
	}

	resolveTargets() {
		if (this.target === "self") {
			return [this.node];
		}

		const scene = this.node.findSceneNode();
		if (!scene || !this.targetName) {
			return [];
		}

		const targets = scene.getDescendants().filter((n) => n.name === this.targetName);
		if (targets.length === 0) {
			console.warn(`ZoneTrigger: no node named "${this.targetName}"`);
		}
		return targets;
	}

	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}

	capture(target, props) {
		const values = {};
		for (const key of Object.keys(props || {})) {
			const value = target[key];
			if (value !== undefined) { // a key the node doesn't have can't be put back
				values[key] = this.clone(value);
			}
		}
		return values;
	}

	assign(target, props) {
		for (const [key, value] of Object.entries(props || {})) {
			try {
				target[key] = this.clone(value);
			} catch (e) {
				console.warn(`ZoneTrigger: couldn't set "${key}" on ${target.name || target.id}`, e);
			}
		}
	}

	// Values are copied so that a node never shares an object (such as userData) with the script's
	// parameters or with another node.
	clone(value) {
		return (value !== null && typeof value === "object") ? JSON.parse(JSON.stringify(value)) : value;
	}
}
