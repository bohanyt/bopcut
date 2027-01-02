/** Whether WebGPU is a program here, and no card: everything it draws costs the processor. */
export function isProgram(device) {
	const { isFallbackAdapter, vendor, architecture, description } = device?.adapterInfo ?? {};
	return !!isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|basic render/i.test(`${vendor} ${architecture} ${description}`);
}
