import { $, mw, OO } from "../../../globals";
import TaskItemController from "../TaskItemController";
import { makeLink, rejection, uniqueArray } from "../../util";
// <nowiki>

const MAIN_NAMESPACE = 0;
const DRAFT_NAMESPACE = 118;

export default class Draftify extends TaskItemController {
	constructor(model, widgets) {
		super(model, widgets);
		this.model.setName(`Moving ${model.pageNames.length > 1 ? "pages" : "page"} to draftspace`);
	}

	/**
	 * Wrap categories in {{Draft categories}}, so that the draft is not placed in article categories. Links to categories, like [[:Category:Foo]], are left alone.
	 * @param {String} wikitext
	 * @returns {String} updated wikitext
	 */
	static wrapCategories(wikitext) {
		const alreadyWrapped = /{{\s*Draft[ _]categories\s*\|/i.test(wikitext);
		if ( alreadyWrapped ) return wikitext;

		const category = "\\[\\[\\s*Category\\s*:[^\\]]*\\]\\]";
		const consecutiveCategories = new RegExp(`${category}(?:\\s*${category})*`, "gi");
		return wikitext.replace(consecutiveCategories, categories => `{{Draft categories|\n${categories}\n}}`);
	}

	transformDraft(page) {
		if ( page.missing ) return rejection("doesNotExist");

		let text;
		try {
			text = this.model.venue.removeNomTemplate(page.content);
		} catch(e) {
			// Error if multiple nom templates found
			return rejection("couldNotUpdate", e);
		}

		const addDraftTemplate = this.model.getPageResults("draftify").some(
			pageResult => this.model.options.getOptionValues(pageResult.selectedResultName).addDraftTemplate
		);
		const draftTemplate = addDraftTemplate ? "{{Draft article|nomove=yes}}\n" : "";
		return {
			text: `${draftTemplate}${Draftify.wrapCategories(text).trim()}\n{{subst:Drafts moved from mainspace}}`,
			summary: this.model.getEditSummary(),
			nocreate: 1
		};
	}

	/**
	 * Follow redirects to find the article to be moved, in case the nominated page was moved during the discussion.
	 * @param {String} pageName
	 * @returns {Promise<String>} title of the article
	 */
	findArticle(pageName) {
		return this.api.get({
			action: "query",
			titles: pageName,
			redirects: 1,
			format: "json",
			formatversion: "2"
		}).then(response => {
			const page = response.query.pages[0];
			if ( page.missing ) return rejection("doesNotExist");
			if ( page.ns !== MAIN_NAMESPACE ) return rejection("notInMainspace");
			return page.title;
		});
	}

	/**
	 * @param {String} article
	 * @param {String} occupiedTitle
	 * @returns {Promise<String>} different draft title chosen by the user
	 */
	promptForDraftTitle(article, occupiedTitle) {
		return OO.ui.prompt(
			`"${occupiedTitle}" already exists. Enter a different draft title for "${article}", or cancel to leave the article where it is.`,
			{ textInput: { value: `${occupiedTitle} (2)` } }
		).then(input => {
			const isCancelled = input === null;
			if ( isCancelled ) return rejection("skipped");

			const title = mw.Title.newFromText(input);
			const isDraftTitle = title && title.getNamespaceId() === DRAFT_NAMESPACE;
			return isDraftTitle
				? title.getPrefixedText()
				: this.promptForDraftTitle(article, occupiedTitle);
		});
	}

	/**
	 * @param {String} article
	 * @param {String} draftTitle
	 * @returns {Promise<Object>} details of the move from the API
	 */
	moveToDraftTitle(article, draftTitle) {
		if ( this.model.aborted ) return rejection("aborted");

		return this.api.movePage(
			article,
			draftTitle,
			{ reason: this.model.getEditSummary() }
		).catch((code, error) => {
			const isTitleOccupied = code === "articleexists" || code === "redirectexists";
			if ( !isTitleOccupied ) return rejection(code, error);

			return this.promptForDraftTitle(article, draftTitle)
				.then(newDraftTitle => this.moveToDraftTitle(article, newDraftTitle));
		});
	}

	editDraft(draftTitle) {
		return this.api.editWithRetry(
			draftTitle,
			null,
			page => this.transformDraft(page),
			() => this.model.trackStep(),
			(code, error, title) => this.handlePageError(code, error, title)
		).catch((errortype, code, error) => {
			if ( errortype === "read" ) {
				this.handlePageError(code, error, draftTitle);
			}
			// Other errors already handled above
		});
	}

	/**
	 * Tag the redirect left behind by the move for speedy deletion. Only needed when the user can't suppress redirects.
	 * @param {String} redirectTitle
	 * @returns {Promise}
	 */
	tagRedirectForDeletion(redirectTitle) {
		const prependToRedirect = (prependtext, summary) => this.api.editWithRetry(
			redirectTitle,
			null,
			() => ({ prependtext, summary, nocreate: 1 })
		);
		const summary = this.model.getEditSummary({
			short: true,
			prefix: "[[WP:R2|R2]] speedy deletion nomination of redirect to draftspace, per"
		});
		return prependToRedirect("{{Db-r2}}\n", summary).then(
			// The redirect isn't categorized for speedy deletion without a null edit, due to T321192
			() => prependToRedirect("", "Null edit").catch(() => $.Deferred().resolve()),
			() => this.model.addWarning(`Could not tag the redirect ${makeLink(redirectTitle)} for speedy deletion`)
		);
	}

	draftify(pageName) {
		if ( this.model.aborted ) return rejection("aborted");

		return this.findArticle(pageName)
			.then(article => this.moveToDraftTitle(article, `Draft:${article}`))
			.then(
				move => {
					this.model.discussion.draftifiedPagesNames.push(move.from);
					if ( move["talkmove-errors"] ) {
						this.model.addWarning(`Could not move the talk page of ${makeLink(move.from)}`);
					}
					return this.editDraft(move.to)
						.then(() => move.redirectcreated && this.tagRedirectForDeletion(move.from));
				},
				(code, error) => {
					this.handlePageError(code, error, pageName, "move");
					this.model.addWarning(`${makeLink(pageName)} was not moved, so its nomination template was not removed`);
				}
			);
	}

	doTask() {
		const pageNames = uniqueArray(this.model.getResolvedPageNames());
		this.model.setTotalSteps(pageNames.length);
		this.model.setDoing();
		// Move pages one at a time, because non-admins have a low rate limit for moves, and so that only one prompt is shown at a time
		return pageNames.reduce(
			(previousPages, pageName) => previousPages.then(() => this.draftify(pageName)),
			$.Deferred().resolve().promise()
		);
	}
}
// </nowiki>
