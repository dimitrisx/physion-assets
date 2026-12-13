/**
 * Ties a key to an action: pushing or kicking a body, turning it, or setting properties on a node,
 * such as a joint's motor. Attach one KeyAction per key; a node can have several.
 *
 * Parameters:
 * - key: The key that drives the action. Keys the editor also uses aren't offered: Space plays and
 *   pauses the scene, S, M, C, R and P pick tools, and 1 to 3 zoom. (default: ArrowUp)
 * - mode: When the action runs. Hold: while the key is down. Press: once each time the key goes
 *   down. Toggle: each press switches the action on or off. (default: Hold)
 * - action: What happens. (default: Push)
 *   - Push: while active, accelerates the body by `vector`, in m/s² (the force is scaled by mass).
 *   - Kick: when it starts, changes the body's velocity by `vector`, in m/s.
 *   - Torque: while active, speeds up the body's turning by `value`, in rad/s².
 *   - Spin: when it starts, changes the body's angular velocity by `value`, in rad/s.
 *   - Set props: when it starts, sets `props` on the target; when it stops (key released in Hold,
 *     switched off in Toggle), sets `releaseProps`. Press never stops, so only `props` is used.
 * - targetName: The node to act on, by name. Empty means the node this script is attached to. Use
 *   it to drive a joint: target the joint and set { "motorEnabled": true, "motorSpeed": 5 }.
 *   (default: "")
 * - vector: The direction and size of Push and Kick. (default: { x: 0, y: 10 })
 * - space: Whether `vector` is in the target's own frame (Local, so it turns with the body, like a
 *   rocket's thrust) or in the scene's (World). (default: Local)
 * - value: The size of Torque and Spin; positive turns counterclockwise. (default: 5)
 * - props: The properties Set props applies when the action starts. (default: {})
 * - releaseProps: The properties Set props applies when the action stops. (default: {})
 *
 * The Toggle state is kept in the node's userData.keyActionToggles, so Undo rewinds it. Keys only
 * reach the scene while it has the keyboard focus: click the scene once before pressing them.
 *
 * Requirements: Push, Kick, Torque and Spin need a target that is a dynamic BodyNode.
 */
class KeyAction {

	static KEY_CODES = (() => {
		const codes = { "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37, "ArrowRight": 39, "Enter": 13, "Shift": 16, "Ctrl": 17 };
		for (let c = 65; c <= 90; c++) {
			if (!"SMCRP".includes(String.fromCharCode(c))) codes[String.fromCharCode(c)] = c;
		}
		for (let d = 4; d <= 9; d++) codes[String(d)] = 48 + d;
		codes["0"] = 48;
		return codes;
	})();

	static PD_key = {
		path: "key",
		defaultValue: "ArrowUp",
		editor: "Select",
		selectOptions: Object.keys(KeyAction.KEY_CODES).map((value) => ({ value, label: value })),
	};
	static PD_mode = {
		path: "mode",
		defaultValue: "hold",
		editor: "Select",
		selectOptions: [
			{ value: "hold", label: "Hold" },
			{ value: "press", label: "Press" },
			{ value: "toggle", label: "Toggle" },
		],
		description: "Hold: while the key is down. Press: once per press. Toggle: each press switches it on or off.",
	};
	static PD_action = {
		path: "action",
		defaultValue: "push",
		editor: "Select",
		selectOptions: [
			{ value: "push", label: "Push" },
			{ value: "kick", label: "Kick" },
			{ value: "torque", label: "Torque" },
			{ value: "spin", label: "Spin" },
			{ value: "props", label: "Set props" },
		],
	};
	static PD_targetName = { path: "targetName", defaultValue: "", description: "Name of the node to act on.\nEmpty = this node." };
	static PD_vector = { path: "vector", defaultValue: { x: 0, y: 10 }, description: "Push: acceleration in m/s². Kick: velocity change in m/s." };
	static PD_space = {
		path: "space",
		defaultValue: "local",
		editor: "Select",
		selectOptions: [
			{ value: "local", label: "Local" },
			{ value: "world", label: "World" },
		],
		description: "Local turns the vector with the body; World keeps it fixed.",
	};
	static PD_value = { path: "value", defaultValue: 5, step: 1, description: "Torque: angular acceleration in rad/s². Spin: angular velocity change in rad/s." };
	static PD_props = { path: "props", defaultValue: {}, description: "Set props: properties set when the action starts." };
	static PD_releaseProps = { path: "releaseProps", defaultValue: {}, description: "Set props: properties set when the action stops." };

	constructor(node) {
		this.node = node;
		this.key = KeyAction.PD_key.defaultValue;
		this.mode = KeyAction.PD_mode.defaultValue;
		this.action = KeyAction.PD_action.defaultValue;
		this.targetName = KeyAction.PD_targetName.defaultValue;
		this.vector = KeyAction.PD_vector.defaultValue;
		this.space = KeyAction.PD_space.defaultValue;
		this.value = KeyAction.PD_value.defaultValue;
		this.props = KeyAction.PD_props.defaultValue;
		this.releaseProps = KeyAction.PD_releaseProps.defaultValue;

		this.wasPressed = false;
		this.wasActive = false;
		this.warned = false;
	}

	update(delta) {
		const code = KeyAction.KEY_CODES[this.key];
		const pressed = code !== undefined && physion.root.keyboardManager.isPressed(code);
		const pressedNow = pressed && !this.wasPressed;
		this.wasPressed = pressed;

		let active = false;
		let started = false;
		let stopped = false;
		if (this.mode === "press") {
			started = pressedNow;
		} else if (this.mode === "toggle") {
			const on = pressedNow ? !this.getToggle() : this.getToggle();
			if (pressedNow) {
				this.setToggle(on);
				started = on;
				stopped = !on;
			}
			active = on;
		} else {
			active = pressed;
			started = pressedNow;
			stopped = !pressed && this.wasActive;
		}
		this.wasActive = active;

		if (!active && !started && !stopped) {
			return;
		}

		const target = this.resolveTarget();
		if (!target) {
			return;
		}

		if (this.action === "props") {
			if (started) this.assign(target, this.props);
			if (stopped) this.assign(target, this.releaseProps);
			return;
		}

		if (!(target instanceof physion.BodyNode) || !target.body) {
			this.warnOnce(`KeyAction: "${this.action}" needs a BodyNode target`);
			return;
		}

		const mass = target.mass ?? 0;
		const inertia = target.body.GetInertia();
		if (this.action === "push" && active) {
			const a = this.getVector(target);
			target.applyForce({ x: a.x * mass, y: a.y * mass });
		} else if (this.action === "kick" && started) {
			const dv = this.getVector(target);
			target.applyLinearImpulse({ x: dv.x * mass, y: dv.y * mass });
		} else if (this.action === "torque" && active) {
			target.body.ApplyTorque(this.value * inertia, true);
		} else if (this.action === "spin" && started) {
			target.applyAngularImpulse(this.value * inertia);
		}
	}

	// ---
	resolveTarget() {
		if (!this.targetName) {
			return this.node;
		}
		const scene = this.node.findSceneNode();
		const target = scene?.getDescendants().find((n) => n.name === this.targetName);
		if (!target) {
			this.warnOnce(`KeyAction: no node named "${this.targetName}"`);
		}
		return target;
	}

	getVector(target) {
		const { x = 0, y = 0 } = this.vector || {};
		if (this.space === "world") {
			return { x, y };
		}
		const a = target.angle * Math.PI / 180;
		return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
	}

	getToggle() {
		return this.node.userData?.keyActionToggles?.[this.key] === true;
	}

	setToggle(on) {
		const toggles = { ...this.node.userData?.keyActionToggles, [this.key]: on };
		this.node.userData = { ...this.node.userData, keyActionToggles: toggles };
	}

	assign(target, props) {
		for (const [key, value] of Object.entries(props || {})) {
			try {
				target[key] = (value !== null && typeof value === "object") ? JSON.parse(JSON.stringify(value)) : value;
			} catch (e) {
				console.warn(`KeyAction: couldn't set "${key}"`, e);
			}
		}
	}

	warnOnce(message) {
		if (!this.warned) {
			this.warned = true;
			console.warn(message);
		}
	}
}
