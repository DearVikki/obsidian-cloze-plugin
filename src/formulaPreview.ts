import { EditorState, Extension, Prec, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, Panel, showPanel, WidgetType } from '@codemirror/view';
import { editorLivePreviewField } from 'obsidian';
import { decodeTex, Formula, paintFormula, parseFormula } from './math';

interface Match extends Formula {
	from: number;
	to: number;
	entry: number;
}

function findFormulas(text: string): Match[] {
	if (!text.includes('cloze-span')) return [];
	const found: Match[] = [];
	const tokens = /^(?: {0,3}>[ \t]?)* {0,3}(`{3,}|~{3,})[^\n]*|`+|<!--|%%|<span\b[^>]*\bclass="cloze-span"[^>]*>/gm;
	if (/^---[ \t]*\r?\n/.test(text)) {
		const end = /\n(?:---|\.\.\.)[ \t]*\r?(?=\n|$)/.exec(text);
		if (!end) return [];
		tokens.lastIndex = end.index + end[0].length;
	}
	let token: RegExpExecArray | null;
	while ((token = tokens.exec(text))) {
		const marker = token[0];
		if (token[1]) {
			const fence = token[1];
			const close = new RegExp('^(?: {0,3}>[ \\t]?)* {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*\\r?$', 'gm');
			close.lastIndex = tokens.lastIndex;
			tokens.lastIndex = close.exec(text) ? close.lastIndex : text.length;
			continue;
		}
		if (marker[0] === '`') {
			const runs = /`+/g;
			runs.lastIndex = tokens.lastIndex;
			let run: RegExpExecArray | null;
			while ((run = runs.exec(text))) {
				if (run[0].length === marker.length) {
					tokens.lastIndex = runs.lastIndex;
					break;
				}
			}
			continue;
		}
		if (marker === '<!--' || marker === '%%') {
			const stop = marker === '<!--' ? '-->' : '%%';
			const end = text.indexOf(stop, tokens.lastIndex);
			tokens.lastIndex = end < 0 ? text.length : end + stop.length;
			continue;
		}
		const bodyStart = tokens.lastIndex;
		const close = text.indexOf('</span>', bodyStart);
		if (close < 0) continue;
		const body = text.slice(bodyStart, close);
		if (body.includes('<span')) continue;
		const attr = /\bdata-cloze-tex="([^"]*)"/.exec(marker);
		const formula = attr ? { tex: decodeTex(attr[1]), display: true } : parseFormula(body);
		if (!formula) continue;
		const entry = attr ? token.index + attr.index + 'data-cloze-tex="'.length :
			bodyStart + body.indexOf('$') + (formula.display ? 2 : 1);
		found.push({ ...formula, from: token.index, to: close + 7, entry });
		tokens.lastIndex = close + 7;
	}
	return found;
}

function render(target: HTMLElement, formula: Formula, view: EditorView) {
	target.textContent = formula.tex;
	void paintFormula(target, formula).then(() => view.requestMeasure())
		.catch(error => console.warn('Cloze formula preview', error));
}

class FormulaWidget extends WidgetType {
	constructor(readonly formula: Match) { super(); }

	eq(other: FormulaWidget) {
		return this.formula.tex === other.formula.tex && this.formula.entry === other.formula.entry
			&& this.formula.display === other.formula.display;
	}

	toDOM(view: EditorView) {
		const node = view.dom.ownerDocument.createElement('span');
		node.className = 'cloze-formula-widget' + (this.formula.display ? ' is-block' : '');
		render(node, this.formula, view);
		node.addEventListener('mousedown', event => {
			if (event.button !== 0) return;
			event.preventDefault();
			view.dispatch({ selection: { anchor: this.formula.entry }, scrollIntoView: true });
			view.focus();
		});
		return node;
	}
}

interface PreviewState {
	matches: Match[];
	active: Match | undefined;
	live: boolean;
	decorations: DecorationSet;
}

export function formulaPreview(enabled: () => boolean): Extension {
	function decorate(state: EditorState, matches: Match[]): PreviewState {
		const live = !!state.field(editorLivePreviewField, false);
		const ranges = [];
		let active: Match | undefined;
		if (enabled()) {
			for (const f of matches) {
				const intersects = (r: { from: number; to: number }) => r.from < f.to && r.to > f.from;
				if (intersects(state.selection.main)) active = f;
				if (live && !state.selection.ranges.some(intersects)) {
					ranges.push(Decoration.replace({ widget: new FormulaWidget(f) }).range(f.from, f.to));
				}
			}
		}
		return { matches, active, live, decorations: Decoration.set(ranges) };
	}

	const field: StateField<PreviewState> = StateField.define<PreviewState>({
		create: state => decorate(state, findFormulas(state.doc.toString())),
		update(value, tr) {
			if (!tr.docChanged && !tr.selection && value.live === !!tr.state.field(editorLivePreviewField, false)) return value;
			return decorate(tr.state, tr.docChanged ? findFormulas(tr.newDoc.toString()) : value.matches);
		},
		provide: field => [
			Prec.highest(EditorView.decorations.from(field, value => value.decorations)),
			showPanel.from(field, value => value.active ? previewPanel : null),
		],
	});

	function previewPanel(view: EditorView): Panel {
		const dom = view.dom.ownerDocument.createElement('div');
		dom.className = 'cloze-formula-preview';
		let previous: Formula | undefined;
		const update = () => {
			const formula = view.state.field(field).active;
			if (!formula || (previous?.tex === formula.tex && previous.display === formula.display)) return;
			previous = formula;
			// A pending render of the previous selection must not overwrite a new one.
			const next = dom.ownerDocument.createElement('span');
			dom.replaceChildren(next);
			render(next, formula, view);
		};
		update();
		return { dom, update };
	}
	return field;
}
