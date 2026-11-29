import { finishRenderMath, loadMathJax, renderMath } from 'obsidian';

export interface Formula {
	tex: string;
	display: boolean;
}

export function parseFormula(source: string): Formula | null {
	const text = source.trim();
	const delimiter = text.startsWith('$$') ? '$$' : '$';
	if (!text.startsWith(delimiter) || !text.endsWith(delimiter)) return null;
	const tex = text.slice(delimiter.length, -delimiter.length);
	if (!tex.trim() || /(?:^|[^\\])(?:\\\\)*\$/.test(tex)) return null;
	return { tex, display: delimiter === '$$' };
}

const entities: Record<string, string> = {
	'&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;',
	'\n': '&#10;', '\r': '&#13;', '\t': '&#9;',
};

function escapeAttribute(value: string): string {
	return value.replace(/[&"<>\n\r\t]/g, ch => entities[ch]);
}

export function decodeTex(value: string): string {
	return value.replace(/&(?:amp|quot|lt|gt|#10|#13|#9);/g, entity =>
		Object.keys(entities).find(ch => entities[ch] === entity)!);
}

export function wrapCloze(content: string, hint?: string): string {
	let attrs = 'class="cloze-span"';
	if (hint) attrs += ' data-cloze-hint="' + escapeAttribute(hint) + '"';
	const formula = parseFormula(content);
	if (!formula?.display) return '<span ' + attrs + '>' + content + '</span>';
	const before = /^\s*/.exec(content)![0];
	const after = /\s*$/.exec(content)![0];
	const tex = formula.tex.trim();
	// A closing $$ at the beginning of a line can consume the following </span>.
	// Keep blank lines and trailing TeX comments out of the Markdown parser.
	const needsAttribute = /\r?\n[ \t]*\r?\n|%[^\r\n]*$/.test(tex);
	const body = needsAttribute ? '…' : '$$' + tex + '$$';
	if (needsAttribute) attrs += ' data-cloze-tex="' + escapeAttribute(formula.tex) + '"';
	return before + '<span ' + attrs + '>' + body + '</span>' + after;
}

export function unwrapClozes(text: string): string {
	return text.replace(/<span\b([^>]*\bclass="cloze-span"[^>]*)>([\s\S]*?)<\/span>/g,
		(match, attributes: string, content: string) => {
			const tex = /\bdata-cloze-tex="([^"]*)"/.exec(attributes);
			return tex ? '$$' + decodeTex(tex[1]) + '$$' : content;
		});
}

export async function paintFormula(target: HTMLElement, formula: Formula): Promise<void> {
	await loadMathJax();
	target.replaceChildren(renderMath(formula.tex, formula.display));
	await finishRenderMath();
}
