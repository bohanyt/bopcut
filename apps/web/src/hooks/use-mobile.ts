import { useEffect, useState } from "react";
import { isPhoneLayout, PHONE_LAYOUT_QUERY } from "@/timeline/components/layout";

/** The editor's phone layout: a narrow window, or a phone held sideways (it follows a rotation). */
export function useIsMobile() {
	const [isMobile, setIsMobile] = useState<boolean | undefined>(undefined);

	useEffect(() => {
		const mql = window.matchMedia(PHONE_LAYOUT_QUERY);
		const onChange = () => setIsMobile(isPhoneLayout());
		mql.addEventListener("change", onChange);
		onChange();
		return () => mql.removeEventListener("change", onChange);
	}, []);

	return !!isMobile;
}
