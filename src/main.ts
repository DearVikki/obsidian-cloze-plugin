import { App, Plugin, Menu, Editor, MarkdownView, Notice, editorLivePreviewField } from 'obsidian';
import lang from './lang';
import DEFAULT_SETTINGS, { ClozePluginSettings, HINT_STRATEGY } from './settings/settingData';
import SettingTab from './settings/settingTab';
import HintModal from './components/modal-hint';
import utils from './utils';
import { ATTRS, CLASSES } from './const';
import langs from './lang/en';
import { paintFormula, parseFormula, unwrapClozes, wrapCloze } from './math';

export default class ClozePlugin extends Plugin {
	settings: ClozePluginSettings;

	isSourceHide = false;
	isPreviewHide = true;

	constructor(app: App, manifest: any) {
		super(app, manifest);
	}

	async onload() {
		console.log('load cloze plugin');
		await this.loadSettings();
		this.addSettingTab(new SettingTab(this.app, this));
		this.initRibbon();
		this.initEditorMenu();
		this.initCommand();
		this.initMarkdownPostProcessor();
		if (editorLivePreviewField && typeof this.registerEditorExtension === 'function') {
			const { formulaPreview } = await import('./formulaPreview');
			this.registerEditorExtension(formulaPreview(() => this.checkTags()));
		}
		this.initPageClickEvent();
		this.initNewWindowPageClickEvent();
	}

	private initRibbon() {
		this.addRibbonIcon('fish', lang.toggle_cloze, (evt: MouseEvent) => {
			if(this.checkTags()) {
				this.togglePageAllHide();
			}
		});
	}

	private initEditorMenu() {
		this.registerEvent(
			this.app.workspace.on("editor-menu", (
				menu: Menu,
				editor: Editor
			): void => {
				const selection = editor.getSelection();
				if (selection && this.checkTags()) {
					if(this.settings.editorMenuAddCloze) {
						menu.addItem((item) => {
							item
								.setTitle(lang.add_cloze)
								.onClick((e) => {
									this.addCloze(editor);
								});
						});
					}
					if (this.settings.editorMenuAddClozeWithHint) {
						menu.addItem((item) => {
							item
								.setTitle(lang.add_cloze_with_hint)
								.onClick((e) => {
									this.addCloze(editor, true);
								});
						});
					}
					if (this.settings.editorMenuRemoveCloze) {
						menu.addItem((item) => {
							item
								.setTitle(lang.remove_cloze)
								.onClick((e) => {
									this.removeCloze(editor);
								});
						});
					}
					
				}
			})
		);
	}

	private initCommand() {
		this.addCommand({
			id: "add-cloze",
			name: lang.add_cloze,
			icon: "fish",
			editorCallback: (editor, ctx) => {
				const selection = editor.getSelection();
				if (selection && this.checkTags()) {
					this.addCloze(editor);
				}
			}
		})

		this.addCommand({
			id: "add-cloze-with-hint",
			name: lang.add_cloze_with_hint,
			icon: "fish-symbol",
			editorCallback: (editor, ctx) => {
				const selection = editor.getSelection();
				if (selection && this.checkTags()) {
					this.addCloze(editor, true);
				}
			}
		})

		this.addCommand({
			id: "remove-cloze",
			name: lang.remove_cloze,
			icon: "fish-off",
			editorCallback: (editor, ctx) => {
				const selection = editor.getSelection();
				if (selection && this.checkTags()) {
					this.removeCloze(editor);
				}
			},
		})

		this.addCommand({
			id: "toggle-cloze",
			name: lang.toggle_cloze,
			callback: () => {
				if(this.checkTags()) {
					this.togglePageAllHide();
				}
			},
		})
	}

	private initMarkdownPostProcessor() {
		this.registerMarkdownPostProcessor((element, context) => {
			if (!this.checkTags()) { return; }

			if (this.settings.fixedClozeWidth) {
				const containerEl = (context as any).containerEl as HTMLElement;
				if (containerEl) {
					containerEl.classList.add(CLASSES.fixedWidth);
				} else {
					new Notice('Cloze plugin: No containerEl.');
				}
			}
			
			// bracketed texts need to be surrounded with span
			if (this.settings.includeBracketed) {
				this.transformBracketedText(element);
			}

			// curly bracketed text need to be surrounded with span
			if (this.settings.includeCurlyBrackets) {
				this.transformCurlyBracketedText(element);
			}

			element.querySelectorAll<HTMLElement>(this.clozeSelector())
				.forEach($cloze => {
					this.renderCloze($cloze);
					if(this.settings.hoverToReveal) {
						this.initClozeMouseOverReveal($cloze);
					}
				});
			
			this.toggleAllHide(element, this.isAllHide());
		})
	}

	private initClozeMouseOverReveal($cloze: HTMLElement) {
		this.registerDomEvent($cloze, 'mouseenter', (event) => {
			if (this.isPreviewMode()) {
				this.setClozeOnHover($cloze, true);
			}
		});
		this.registerDomEvent($cloze, 'mouseleave', (event) => {
			if (this.isPreviewMode()) {
				this.setClozeOnHover($cloze, false);
			}
		});
	}

	private initPageClickEvent() {
		this.registerDomEvent(document, 'click', (event) => {
			if (this.isPreviewMode()) {
				this.toggleHide(utils.getClozeEl(event.target as HTMLElement));
			}
		});
		
		this.registerDomEvent(document, 'contextmenu', (event)=>{
			if (this.isPreviewMode()) { 
				this.onRightClick(event, utils.getClozeEl(event.target as HTMLElement));
			}
		});
	}

	// init for new window
	private initNewWindowPageClickEvent() {
		const handler = (event: MouseEvent) => {
			this.toggleHide(utils.getClozeEl(event.target as HTMLElement));
		}
		this.app.workspace.on('window-open', (a, win)=>{
			if(win !== null) {
				// remove it as event listener will be preserved in new window
				win.document.addEventListener("click", handler);
			}
		});
		this.app.workspace.on('window-close', (a, win)=>{
			if(win !== null) {
				// remove it as event listener will be preserved in new window
				win.document.removeEventListener("click", handler);
			}
		});
	}

	private onRightClick(event: MouseEvent, $cloze: HTMLElement | null) {
		if(!$cloze) return;
		if(!utils.isClozeHide($cloze)) return;
		if(utils.hasCustomHint($cloze)) return;
		const menu = new Menu();
		menu.addItem((item) =>
			item
			.setTitle(langs.reveal_more_hint)
			.setIcon("snail")
			.onClick(() => {
				this.revealMoreHint($cloze);
			})
		);
		menu.showAtMouseEvent(event);
	}

	private isPreviewMode(): boolean {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (view == null) return true; // Under canvas mode
		return view.getMode() === 'preview';
	}

	private isAllHide(): boolean {
		return this.isPreviewMode() ? this.isPreviewHide : this.isSourceHide;
	}

	// Extract and verify tags - works in both preview and edit mode
	private checkTags(): boolean {
		if (this.settings.selectorTag === '' || this.settings.selectorTag === "#") { // Skip of this feature is not used
			return true;
		}

		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (activeView) {
			const { app, file } = activeView;
			if (file) {
				const cachedMetadata = app.metadataCache.getFileCache(file);
				const tags = (cachedMetadata?.tags || []).map(t => t.tag);
				const frontmatterTags = cachedMetadata?.frontmatter?.tags || [];
				return [...frontmatterTags, ...tags].some((t:string) => {
					if(!t.startsWith('#')) {
						t = '#' + t;
					}
					return t.toLowerCase() === this.settings.selectorTag.toLowerCase();
				});
			}
		}
		return false;
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		this.isPreviewHide = this.settings.defaultHide;
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.isPreviewHide = this.settings.defaultHide;
	}

	clozeSelector = () => {
		const selectors = ['.cloze-span'];
		if (this.settings.includeHighlighted) {
			selectors.push('mark');
			selectors.push('.cm-highlight');
		}
		if (this.settings.includeUnderlined) {
			selectors.push('u');
		}
		if (this.settings.includeBolded) {
			selectors.push('strong');
			selectors.push('.cm-strong');
		}
		if (this.settings.includeItalics) {
			selectors.push('em');
			selectors.push('.cm-em');
		}
		return selectors.join(', ');
	}

	private surroundBracketedText(element: HTMLElement, pattern: RegExp) {
		const selector = '.math, mjx-container, .cloze-span';
		element.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, li, td, th, code').forEach(item => {
			if (item.closest(selector)) return;
			const replacement = '<span class="cloze-span">$1</span>';
			if (item.innerHTML.replace(pattern, replacement) === item.innerHTML) return;

			// Keep Obsidian's pending math nodes while transforming the surrounding markup.
			const protectedNodes = Array.from(item.querySelectorAll(selector))
				.filter(node => !node.parentElement?.closest(selector));
			let slotAttribute = 'data-cloze-slot';
			while (item.querySelector('[' + slotAttribute + ']')) slotAttribute += '-';
			const slots = protectedNodes.map((node, index) => {
				const slot = item.ownerDocument.createElement('span');
				slot.setAttribute(slotAttribute, String(index));
				node.replaceWith(slot);
				return slot;
			});
			const html = item.innerHTML;
			const transformed = html.replace(pattern, replacement);
			if (transformed === html) {
				slots.forEach((slot, i) => slot.replaceWith(protectedNodes[i]));
				return;
			}
			item.innerHTML = transformed;
			item.querySelectorAll('[' + slotAttribute + ']').forEach(slot => {
				const original = protectedNodes[Number(slot.getAttribute(slotAttribute))];
				if (original) slot.replaceWith(original);
			});
		});
	}

	transformBracketedText = (element: HTMLElement) => this.surroundBracketedText(element, /\[(.*?)\]/g);
	transformCurlyBracketedText = (element: HTMLElement) => this.surroundBracketedText(element, /\{(.*?)\}/g);

	renderCloze = ($cloze: HTMLElement) => {
		if ($cloze.classList.contains(CLASSES.cloze)) return;
		const doc = $cloze.ownerDocument;
		const hint = doc.createElement('span');
		const content = doc.createElement('span');
		hint.className = CLASSES.hint;
		content.className = CLASSES.clozeContent;

		const stored = $cloze.getAttribute('data-cloze-tex');
		const first = $cloze.firstElementChild;
		const native = first?.matches('.math, mjx-container') && Array.from($cloze.childNodes)
			.every(node => node === first || (node.nodeType === 3 && !node.textContent?.trim())) ? first : null;
		const raw = !native && !first && $cloze.matches('.cloze-span')
			? parseFormula($cloze.textContent || '') : null;
		const formula = stored !== null ? { tex: stored, display: true } : raw;
		if (formula) {
			content.textContent = formula.tex;
			$cloze.textContent = '';
			void paintFormula(content, formula).catch(error => console.warn('Cloze formula', error));
		} else {
			// Obsidian can still be typesetting these exact nodes.
			while ($cloze.firstChild) content.appendChild($cloze.firstChild);
		}
		if (formula || native) {
			$cloze.classList.add('cloze-math');
			$cloze.setAttribute('role', 'button');
			$cloze.setAttribute('aria-label', $cloze.getAttribute(ATTRS.hint) || lang.toggle_cloze);
			$cloze.tabIndex = 0;
			const toggle = (event: Event) => {
				if ($cloze.closest('.markdown-source-view')) return;
				event.preventDefault();
				event.stopPropagation();
				this.setClozeOnHover($cloze, false);
				this.toggleHide($cloze);
			};
			$cloze.addEventListener('click', toggle);
			$cloze.addEventListener('keydown', event => {
				if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) toggle(event);
			});
			if (formula?.display || native?.matches('.math-block, [display="true"]')) {
				$cloze.classList.add('cloze-math-block');
			}
			const tex = formula?.tex || native?.querySelector('mjx-math')?.getAttribute('data-latex') || native?.textContent;
			if (tex) content.setAttribute('data-cloze-answer', tex.trim());
		}
		$cloze.classList.add(CLASSES.cloze);
		$cloze.append(hint, content);
		this.initHint($cloze);
	}

	initHint = ($cloze: HTMLElement) => {
		let hint = "";
		if(utils.hasCustomHint($cloze)) { 							// if we have attribute: data-cloze-hint then
			hint = utils.getClozeCustomHint($cloze); 				// use it                 
		} else {
			const textContent = utils.getClozeContent($cloze);
			if(this.settings.hintStrategy === HINT_STRATEGY.count) {
				hint = textContent.slice(0, this.settings.hintCount);
			} else if(this.settings.hintStrategy === HINT_STRATEGY.percentage) {
				hint = textContent.slice(0, Math.ceil(textContent.length * this.settings.hintPercentage));
			}
		}
		utils.setClozeHint($cloze, hint);
	}

	// ----------- cloze interaction ------------

	hideClozeContent = (target: HTMLElement | null) => {
		if(!target) return;
		if(!target.getAttribute(ATTRS.hide)) {                         
			target.setAttribute(ATTRS.hide, 'true');     // add attribute: data-cloze-hide: true
		}
		this.updateClozeClass(target);                 			// update class
		this.initHint(target);                 			// reinit hint
	}

	showClozeContent = (target: HTMLElement | null) => {
		if(!target) return;
		if(target.getAttribute(ATTRS.hide)) {      					  
			target.removeAttribute(ATTRS.hide);        					  // remove attribute: data-cloze-hide:true
		}
		this.updateClozeClass(target);
	}

	setClozeOnHover = (target: HTMLElement | null, hoverState: boolean) => {
		if(!target) return;
		if(hoverState) {
			target.setAttribute(ATTRS.hover, 'true');
		} else {
			target.removeAttribute(ATTRS.hover);
		}
		this.updateClozeClass(target);
	}

	updateClozeClass = (target: HTMLElement) => {
		if(target.getAttribute(ATTRS.hover) || !target.getAttribute(ATTRS.hide)) {
			target.classList.remove(CLASSES.colzeHide);
		} else {
			target.classList.add(CLASSES.colzeHide);
		}
		if (target.classList.contains('cloze-math')) {
			target.setAttribute('aria-expanded', String(!target.classList.contains(CLASSES.colzeHide)));
		}
	}

	toggleHide(target: HTMLElement | null) {
		if(!target) return;
		if (target.getAttribute(ATTRS.hide)) {
			this.showClozeContent(target);
		} else {
			this.hideClozeContent(target);
		}
	}

	toggleAllHide(dom: HTMLElement | Document | null = document, hide: boolean) {
		if (dom && this.checkTags()) {
			const marks = dom.querySelectorAll<HTMLElement>(this.clozeSelector());
			if (hide) {
				marks.forEach((mark) => {
					this.hideClozeContent(mark);
				})
			} else {
				marks.forEach((mark) => {
					this.showClozeContent(mark);
				})
			}
		}
	}

	togglePageAllHide() {
		const mostRecentLeaf = this.app.workspace.getMostRecentLeaf() as unknown as {containerEl: HTMLElement};
		if (!mostRecentLeaf) return;
		const leafContainer = mostRecentLeaf.containerEl as HTMLElement;
		if(!leafContainer) return;
		if(this.isPreviewMode()) {
			const nodeContainers = leafContainer.querySelectorAll<HTMLElement>('.markdown-preview-view');
			nodeContainers.forEach((nodeContainer) => {
				this.toggleAllHide(nodeContainer, !this.isPreviewHide);
			})
			this.isPreviewHide = !this.isPreviewHide;
		} else {
			const nodeContainers = leafContainer.querySelectorAll<HTMLElement>('.markdown-source-view');
			nodeContainers.forEach((nodeContainer) => {
				this.toggleAllHide(nodeContainer, !this.isSourceHide);
			})
			this.isSourceHide = !this.isSourceHide;
		}
	}

	addCloze = (editor: Editor, needHint?: boolean) => {
		const content = unwrapClozes(editor.getSelection());
		const apply = (hint?: string) => {
			editor.replaceSelection(wrapCloze(content, hint));
			editor.blur();
		};
		if (needHint) new HintModal(this.app, content, apply).open();
		else apply();
	}

	removeCloze = (editor: Editor) => {
		editor.replaceSelection(unwrapClozes(editor.getSelection()));
	};

	revealMoreHint = ($cloze: HTMLElement) => {
		const currentHint = utils.getClozeCurrentHint($cloze);
		const hintLength = currentHint.length + 3;
		utils.setClozeHint($cloze, utils.getClozeContent($cloze).slice(0, hintLength));
	}
}

