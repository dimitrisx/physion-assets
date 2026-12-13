/**
 * Counts the bodies that enter a zone: goals scored, coins collected, laps driven, balls in a bin.
 * The count can be shown on a text node, and reaching a goal can change another node, for example
 * open a door or reveal a "You win!" sign.
 *
 * Parameters:
 * - userDataFilter: Only bodies whose userData contains all of these key/value pairs are counted,
 *   for example { "coin": true }. {} counts every body. (default: {})
 * - consume: Remove each counted body from the scene, like a coin that is picked up.
 *   (default: false)
 * - displayName: The name of the node(s) that show the count, such as a TextNode or a rectangle
 *   with text. Leave empty to show it nowhere. (default: "")
 * - displayTemplate: The text shown, where {count} is the count and {goal} is the goal.
 *   (default: "{count}")
 * - goal: The count that reaches the goal. 0 = no goal. (default: 0)
 * - goalTarget: The name of the node(s) changed when the goal is reached. (default: "")
 * - goalProps: The properties set on them then, for example { "sensor": true, "alpha": 0.2 } to
 *   open a door. (default: {})
 *
 * A body counts once each time it enters; one that stays inside isn't counted again. The count is
 * kept in userData.count and the goal in userData.goalReached, so Undo rewinds both.
 *
 * Requirements: Must be attached to a BodyNode, normally a static sensor. Box2D doesn't report
 * contacts between two non-dynamic bodies, so only dynamic bodies are counted.
 */
class Counter {

	static PD_userDataFilter = { path: "userDataFilter", defaultValue: {}, description: "Only bodies whose userData contains these key/value pairs are counted.\n{} = every body." };
	static PD_consume = { path: "consume", defaultValue: false, description: "Remove each counted body, like a coin picked up." };
	static PD_displayName = { path: "displayName", defaultValue: "", description: "Name of the node(s) that show the count." };
	static PD_displayTemplate = { path: "displayTemplate", defaultValue: "{count}", description: "The text shown.\n{count} = the count, {goal} = the goal." };
	static PD_goal = { path: "goal", defaultValue: 0, min: 0, step: 1, description: "The count that reaches the goal.\n0 = no goal." };
	static PD_goalTarget = { path: "goalTarget", defaultValue: "", description: "Name of the node(s) changed when the goal is reached." };
	static PD_goalProps = { path: "goalProps", defaultValue: {}, description: "Properties set on goalTarget when the goal is reached." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("Counter can only be attached to a BodyNode");
			return;
		}

		this.userDataFilter = Counter.PD_userDataFilter.defaultValue;
		this.consume = Counter.PD_consume.defaultValue;
		this.displayName = Counter.PD_displayName.defaultValue;
		this.displayTemplate = Counter.PD_displayTemplate.defaultValue;
		this.goal = Counter.PD_goal.defaultValue;
		this.goalTarget = Counter.PD_goalTarget.defaultValue;
		this.goalProps = Counter.PD_goalProps.defaultValue;

		this.contactCounts = new Map(); // BodyNode -> touching fixture pairs
		this.inside = new Set(); // counted bodies still inside, as of the last update
	}

	onSceneStarted() {
		this.show();
	}

	update(delta) {
		if (!this.node) {
			return;
		}

		// Compared with the last frame, so a body that loses and regains contact within a step (its
		// fixtures rebuilt) isn't counted twice
		const nowInside = new Set();
		let entered = 0;
		for (const [body, count] of this.contactCounts) {
			if (count <= 0 || !body.parent) {
				this.contactCounts.delete(body);
				continue;
			}
			if (this.inside.has(body)) {
				nowInside.add(body);
			} else if (body.bodyType === "dynamic" && this.matchesFilter(body)) {
				nowInside.add(body);
				entered++;
				if (this.consume) {
					body.ttl = 0;
				}
			}
		}
		this.inside = nowInside;

		if (entered > 0) {
			const count = (this.node.userData?.count || 0) + entered;
			this.node.userData = { ...this.node.userData, count };
			this.show();

			if (this.goal > 0 && count >= this.goal && !this.node.userData.goalReached) {
				this.node.userData = { ...this.node.userData, goalReached: true };
				this.findNamed(this.goalTarget).forEach((target) => this.assign(target, this.goalProps));
			}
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
	show() {
		if (!this.node || !this.displayName) {
			return;
		}
		const text = String(this.displayTemplate ?? "{count}")
			.replace(/\{count\}/g, String(this.node.userData?.count || 0))
			.replace(/\{goal\}/g, String(this.goal));
		this.findNamed(this.displayName).forEach((display) => {
			if ("text" in display && display.text !== text) {
				display.text = text;
			}
		});
	}

	findNamed(name) {
		if (!name) {
			return [];
		}
		const scene = this.node.findSceneNode();
		return scene ? scene.getDescendants().filter((n) => n.name === name) : [];
	}

	assign(target, props) {
		for (const [key, value] of Object.entries(props || {})) {
			try {
				target[key] = (value !== null && typeof value === "object") ? JSON.parse(JSON.stringify(value)) : value;
			} catch (e) {
				console.warn(`Counter: couldn't set "${key}"`, e);
			}
		}
	}

	matchesFilter(body) {
		const filter = this.userDataFilter || {};
		const userData = body.userData || {};
		return Object.keys(filter).every((key) => userData[key] === filter[key]);
	}
}
