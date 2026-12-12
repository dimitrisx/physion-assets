/**
 * Decides what happens to a body that leaves the play area: it is put back where it started (or at
 * its last checkpoint), it wraps around to the opposite edge like in Asteroids, or it is removed.
 *
 * Parameters:
 * - mode: Respawn puts the body back with no velocity, Wrap moves it to the opposite edge and keeps
 *   its velocity, Destroy removes it from the scene. (default: Respawn)
 * - area: The play area: the Visible area of the screen, or a Custom rectangle. The visible area
 *   changes with zoom and window size, so use a custom rectangle where results must not depend on
 *   the screen. (default: Visible area)
 * - rect: The custom rectangle, given by its center and size in meters. (default: the 19.2 x 10.8 m
 *   rectangle around the origin)
 * - openTop: Leaving through the top doesn't count, so a body thrown upwards can fall back in. With
 *   Wrap, bodies only wrap from the bottom to the top and between the sides. (default: true)
 * - respawnDelayMs: With Respawn, how long the body stays hidden and out of the simulation before
 *   it comes back, in milliseconds. (default: 0)
 *
 * The respawn point is the body's position and angle when the simulation first runs, kept in
 * userData.respawnPoint as { x, y, angle }. Set userData.respawnPoint to move it, for example with
 * a ZoneTrigger checkpoint whose enterProps is { "userData": { "respawnPoint": { "x": 3, "y": 1 } } }.
 * Each respawn adds one to userData.respawns. Everything lives in userData, so Undo rewinds it along
 * with the rest of the scene. After moving the body in the editor, delete userData.respawnPoint (or
 * Undo the run) so it respawns from its new place.
 *
 * Requirements: Must be attached to a BodyNode.
 */
class Respawner {

	static PD_mode = {
		path: "mode",
		defaultValue: "respawn",
		editor: "Select",
		selectOptions: [
			{ value: "respawn", label: "Respawn" },
			{ value: "wrap", label: "Wrap" },
			{ value: "destroy", label: "Destroy" },
		],
		description: "What happens to the body when it leaves the play area.",
	};
	static PD_area = {
		path: "area",
		defaultValue: "view",
		editor: "Select",
		selectOptions: [
			{ value: "view", label: "Visible area" },
			{ value: "rect", label: "Custom rectangle" },
		],
		description: "The play area.\nThe visible area changes with zoom and window size.",
	};
	static PD_rect = { path: "rect", defaultValue: { x: 0, y: 0, width: 19.2, height: 10.8 }, description: "The custom play area: its center (x, y) and size, in meters." };
	static PD_openTop = { path: "openTop", defaultValue: true, description: "Leaving through the top doesn't count, so thrown bodies can fall back in." };
	static PD_respawnDelayMs = { path: "respawnDelayMs", defaultValue: 0, min: 0, step: 100, description: "How long the body stays away before it respawns, in milliseconds." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("Respawner can only be attached to a BodyNode");
			return;
		}

		this.mode = Respawner.PD_mode.defaultValue;
		this.area = Respawner.PD_area.defaultValue;
		this.rect = Respawner.PD_rect.defaultValue;
		this.openTop = Respawner.PD_openTop.defaultValue;
		this.respawnDelayMs = Respawner.PD_respawnDelayMs.defaultValue;
	}

	update(delta) {
		const node = this.node;
		if (!node || !node.parent) {
			return;
		}

		if (!node.userData?.respawnPoint) {
			this.setUserData({ respawnPoint: { x: node.x, y: node.y, angle: node.angle } });
		}

		const pending = node.userData.respawnPending;
		if (pending !== undefined) {
			const left = pending - delta;
			if (left > 0) {
				this.setUserData({ respawnPending: left });
			} else {
				this.respawn();
			}
			return;
		}

		const bounds = this.getBounds();
		if (!bounds) {
			return;
		}

		const { x, y } = node;
		const leftOut = x < bounds.left;
		const rightOut = x > bounds.right;
		const bottomOut = y < bounds.bottom;
		const topOut = !this.openTop && y > bounds.top;
		if (!leftOut && !rightOut && !bottomOut && !topOut) {
			return;
		}

		if (this.mode === "destroy") {
			node.ttl = 0;
		} else if (this.mode === "wrap") {
			const width = bounds.right - bounds.left;
			const height = bounds.top - bounds.bottom;
			if (leftOut) node.x = x + width;
			if (rightOut) node.x = x - width;
			if (bottomOut) node.y = y + height;
			if (topOut) node.y = y - height;
		} else {
			this.setUserData({ respawns: (node.userData.respawns || 0) + 1 });
			if (this.respawnDelayMs > 0) {
				this.hide();
			} else {
				this.respawn();
			}
		}
	}

	// ---
	getBounds() {
		if (this.area === "rect") {
			const { x = 0, y = 0, width = 0, height = 0 } = this.rect || {};
			return { left: x - width / 2, right: x + width / 2, bottom: y - height / 2, top: y + height / 2 };
		}

		const scene = this.node.findSceneNode();
		if (!scene) {
			return undefined;
		}
		const r = scene.viewport.getSceneRect();
		return { left: r.x, right: r.x + r.width, bottom: r.y, top: r.y + r.height };
	}

	// Taken out of the simulation and made invisible until the delay is up. The alpha it had is kept
	// in userData so that it comes back looking the same, after a save and load too.
	hide() {
		this.setUserData({ respawnPending: this.respawnDelayMs, respawnAlpha: this.node.alpha });
		this.node.alpha = 0;
		this.node.active = false;
	}

	respawn() {
		const node = this.node;
		const { respawnPoint, respawnAlpha } = node.userData;

		node.x = respawnPoint.x;
		node.y = respawnPoint.y;
		if (respawnPoint.angle !== undefined) {
			node.angle = respawnPoint.angle;
		}
		node.linearVelocityX = 0;
		node.linearVelocityY = 0;
		node.angularVelocity = 0;

		if (respawnAlpha !== undefined) {
			node.alpha = respawnAlpha;
		}
		node.active = true;

		const userData = { ...node.userData };
		delete userData.respawnPending;
		delete userData.respawnAlpha;
		node.userData = userData;
	}

	// Replaced rather than changed in place, so that the scene's snapshots (Undo) never share the object
	setUserData(values) {
		this.node.userData = { ...this.node.userData, ...values };
	}
}
