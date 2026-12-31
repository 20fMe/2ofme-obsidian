import { addIcon } from 'obsidian';

/** 2ofMe's logo, in the color of the text beside it, so it follows the theme. */
export const LOGO = '2ofme';

export function addLogo(): void {
	addIcon(
		LOGO,
		'<rect x="33" y="6" width="61" height="61" rx="13" fill="currentColor" opacity="0.4"/><rect x="6" y="33" width="61" height="61" rx="13" fill="currentColor"/>',
	);
}
