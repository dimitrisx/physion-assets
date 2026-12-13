/**
 * Moves a body along a path at a steady speed: through the points of a PolylineNode, or through a
 * list of points. Use it for moving platforms, elevators, patrolling enemies or conveyor carts.
 *
 * The body is moved by setting its velocity, not its position, so bodies resting on it are carried
 * along. Kinematic bodies are the best fit; a dynamic body follows too, but collisions push it off
 * course for a moment and gravity pulls on it between steps.
 *
 * Parameters:
 * - pathName: The name of a PolylineNode whose points make the path. Make it inactive so that it
 *   doesn't collide with anything. Leave empty to use `points`. (default: "")
 * - points: The path as a list of scene points, used when pathName is empty, for example
 *   [{ "x": -3, "y": 0 }, { "x": 3, "y": 0 }]. (default: [])
 * - speed: How fast the body moves, in meters per second. (default: 2)
 * - mode: Loop goes from the last point back to the first; Ping-pong turns around at either end;
 *   Once stops at the last point. (default: Loop)
 * - waitMs: How long the body pauses at each point, in milliseconds. (default: 0)
 * - faceHeading: Turn the body to face its direction of travel, with its local x axis.
 *   (default: false)
 *
 * The body starts by heading to the first point. Its progress is kept in userData.pathFollower,
 * so Undo rewinds it.
 *
 * Requirements: Must be attached to a BodyNode.
 */
class PathFollower {

	static PD_pathName = { path: "pathName", defaultValue: "", description: "Name of the PolylineNode to follow.\nEmpty = use points." };
	static PD_points = { path: "points", defaultValue: [], description: "The path as scene points, used when pathName is empty." };
	static PD_speed = { path: "speed", defaultValue: 2, min: 0, step: 0.5, description: "Speed along the path, in meters per second." };
	static PD_mode = {
		path: "mode",
		defaultValue: "loop",
		editor: "Select",
		selectOptions: [
			{ value: "loop", label: "Loop" },
			{ value: "pingpong", label: "Ping-pong" },
			{ value: "once", label: "Once" },
		],
	};
	static PD_waitMs = { path: "waitMs", defaultValue: 0, min: 0, step: 100, description: "Pause at each point, in milliseconds." };
	static PD_faceHeading = { path: "faceHeading", defaultValue: false, description: "Turn the body to face its direction of travel." };

	constructor(node) {
		this.node = node instanceof physion.BodyNode ? node : undefined;
		if (!this.node) {
			console.warn("PathFollower can only be attached to a BodyNode");
			return;
		}

		this.pathName = PathFollower.PD_pathName.defaultValue;
		this.points = PathFollower.PD_points.defaultValue;
		this.speed = PathFollower.PD_speed.defaultValue;
		this.mode = PathFollower.PD_mode.defaultValue;
		this.waitMs = PathFollower.PD_waitMs.defaultValue;
		this.faceHeading = PathFollower.PD_faceHeading.defaultValue;
		this.warned = false;
	}

	update(delta) {
		const node = this.node;
		if (!node || !node.parent || delta <= 0) {
			return;
		}

		const points = this.getPoints();
		if (points.length === 0) {
			return;
		}

		const state = { index: 0, direction: 1, wait: 0, done: false, ...node.userData?.pathFollower };
		state.index = Math.min(state.index, points.length - 1);

		if (state.done || state.wait > 0) {
			state.wait = Math.max(0, state.wait - delta);
			this.setVelocity(0, 0);
			this.save(state);
			return;
		}

		const dt = delta / 1000;
		const target = points[state.index];
		const dx = target.x - node.x;
		const dy = target.y - node.y;
		const distance = Math.hypot(dx, dy);

		if (distance <= this.speed * dt) {
			// Close enough to arrive during the next step: cover exactly the distance left, then move on
			this.setVelocity(dx / dt, dy / dt);
			this.advance(state, points.length);
			state.wait = this.waitMs;
		} else {
			this.setVelocity(dx / distance * this.speed, dy / distance * this.speed);
		}
		this.save(state);
	}

	// ---
	advance(state, count) {
		if (this.mode === "once") {
			if (state.index >= count - 1) state.done = true;
			else state.index++;
		} else if (this.mode === "pingpong") {
			if (count > 1 && (state.index + state.direction < 0 || state.index + state.direction > count - 1)) {
				state.direction = -state.direction;
			}
			state.index = Math.max(0, Math.min(count - 1, state.index + state.direction));
		} else {
			state.index = (state.index + 1) % count;
		}
	}

	setVelocity(vx, vy) {
		const node = this.node;
		node.linearVelocityX = vx;
		node.linearVelocityY = vy;
		if (this.faceHeading && (vx !== 0 || vy !== 0)) {
			node.angle = Math.atan2(vy, vx) * 180 / Math.PI;
			node.angularVelocity = 0;
		}
	}

	save(state) {
		this.node.userData = { ...this.node.userData, pathFollower: state };
	}

	getPoints() {
		if (!this.pathName) {
			return Array.isArray(this.points) ? this.points : [];
		}

		const scene = this.node.findSceneNode();
		const path = scene?.getDescendants().find((n) => n.name === this.pathName);
		if (!path || !Array.isArray(path.polyline)) {
			if (!this.warned) {
				this.warned = true;
				console.warn(`PathFollower: no PolylineNode named "${this.pathName}"`);
			}
			return [];
		}

		// The polyline's points are in its own frame
		const a = path.angle * Math.PI / 180;
		return path.polyline.map((p) => ({
			x: path.x + p.x * Math.cos(a) - p.y * Math.sin(a),
			y: path.y + p.x * Math.sin(a) + p.y * Math.cos(a),
		}));
	}
}
