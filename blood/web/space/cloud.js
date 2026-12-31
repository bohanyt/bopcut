// Points without surfaces between them, as a scan has.

/**
 * How large the points of a cloud are drawn, in its own units: about as far as they are apart when they are spread over
 * its outside, so that a scan looks closed.
 */
export function pointSize(geometry) {
	geometry.computeBoundingSphere();
	const radius = geometry.boundingSphere?.radius || 1;
	const count = Math.max(1, geometry.getAttribute("position")?.count ?? 1);
	return Math.max((2 * radius) / Math.sqrt(count), radius / 1000);
}

/** Draws the points of a model as large as `pointSize` says at the size the model has. A .glb cannot say how large they are. */
export function drawPoints(root) {
	root.traverse((each) => {
		if (!each.isPoints) return;
		const material = each.material.clone();
		material.size = pointSize(each.geometry);
		material.sizeAttenuation = true;
		material.onBeforeCompile = (shader) => {
			shader.vertexShader = shader.vertexShader.replace("gl_PointSize = size;", "gl_PointSize = size * length( modelMatrix[ 0 ].xyz ) * projectionMatrix[ 1 ][ 1 ];");
		};
		each.material = material;
	});
}
