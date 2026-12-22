/**
 * This script is used to deploy files to the wiki.
 * You must have interface-admin rights to use this.
 * 
 * ----------------------------------------------------------------------------
 *    Set up:
 * ----------------------------------------------------------------------------
 * For Gadget Deploy, set API_URL and ACCESS_TOKEN instead of using a file.
 * For local bot-password deployment:
 * 1) Use [[Special:BotPasswords]] to get credentials. Make sure you enable
 *    sufficient permissions.
 * 2) Create a JSON file to store the username and password. This should be
 *    a plain JSON object with keys "username" and "password", see README
 *    file for an example. Save it here in the "scripts" directory with file
 *    name "credentials.json".
 *    IMPORTANT: Never commit this file to the repository!
 * 
 * ---------------------------------------------------------------------------
 *    Pre-deployment checklist:
 * ---------------------------------------------------------------------------
 * 1) Changes committed and merged to master branch on GitHub repo
 * 2) Currently on master branch, and synced with GitHub repo
 * 3) Version bumped, and that change commited and synced to GitHub repo 
 * 3) Run a full build using "npm run build"
 * When all of the above are done ==> you are ready to proceed with deployment
 * 
 * --------------------------------------------------------------------------
 *    Usage:
 * --------------------------------------------------------------------------
 * Ensure the pre-deployment steps above are completed, unless you are only
 * deploying to the testwiki (test.wikipedia.org). Then, run this script:
 * In the terminal, enter
 *     node scripts/deploy.js
 * and supply the requested details.
 * Notes:
 * - The default summary if not specified is "Updated from repository"
 * - Edit summaries will be prepended with the version number from
 *   the package.json file
 * - Changes to gadget definitions need to be done manually
 */
const fs = require("fs");
const path = require("path");
const {Mwn} = require("mwn");
const {execSync} = require("child_process");
const prompt = require("prompt-sync")({sigint: true});
const credentials = (() => {
	let creds = {};
	const filePath = path.join(__dirname, "credentials.json");
	if (fs.existsSync(filePath)) {
		try {
			creds = JSON.parse(fs.readFileSync(filePath, "utf8"));
		} catch (e) {
			console.error("Failed to parse scripts/credentials.json:", e);
			process.exit(1);
		}
	}
	if (process.env.API_URL) creds.site = process.env.API_URL;
	if (process.env.ACCESS_TOKEN) creds.accessToken = process.env.ACCESS_TOKEN;
	if (process.env.USERNAME) creds.username = process.env.USERNAME;
	if (process.env.PASSWORD) creds.password = process.env.PASSWORD;
	return creds;
})();

function logError(error) {
	error = error || {};
	console.log(
		(error.info || "Unknown error")+"\n",
		JSON.stringify(error.response||error)
	);
}

// Check for --quick parameter. Quick mode deploys to both enwiki and enwiki-beta, without prompting for any info. Also used in gadget-deploy.
const quick = process.argv.includes("--quick");
const config = [];

if (quick) {
	if (credentials.site) {
		config.push({
			apiUrl: credentials.site,
			beta: "y",
			userComment: "",
			consoleMessage: "QUICK MODE: Using defaults (configured site, beta, blank edit summary, auto-continue)"
		});
		config.push({
			apiUrl: credentials.site,
			beta: "n",
			userComment: "",
			consoleMessage: "QUICK MODE: Using defaults (configured site, main, blank edit summary, auto-continue)"
		});
	} else {
		config.push({
			apiUrl: "https://en.wikipedia.org/w/api.php",
			beta: "y",
			userComment: "",
			consoleMessage: "QUICK MODE: Using defaults (en, beta, blank edit summary, auto-continue)"
		});
		config.push({
			apiUrl: "https://en.wikipedia.org/w/api.php",
			beta: "n",
			userComment: "",
			consoleMessage: "QUICK MODE: Using defaults (en, main, blank edit summary, auto-continue)"
		});
	}
} else {
	// Prompt user for info
	const wiki = prompt("> Wikipedia subdomain: ");
	const beta = prompt("> Beta deployment [Y/n]: ");
	const userComment = prompt("> Edit summary message (optional): ");
	config.push({
		apiUrl: `https://${wiki}.wikipedia.org/w/api.php`,
		beta: beta,
		userComment: userComment,
		consoleMessage: null
	});

}

async function deploy(config) {
	for (let i = 0; i < config.length; i++) {
		const apiUrl = config[i].apiUrl;
		const beta = config[i].beta;
		const userComment = config[i].userComment;
		const consoleMessage = config[i].consoleMessage;

		if (consoleMessage) {
			console.log(consoleMessage);
		}

		// Extract info for edit summary.
		const version = require("../package.json").version;
		const sha = execSync("git rev-parse --short HEAD").toString("utf8").trim();
		const editSummary = `v${version} at ${sha}: ${userComment || "Updated from repository"}`;
		console.log(`Edit summary is: "${editSummary}"`);

		const isBeta = beta.trim().toUpperCase() !== "N";
		const deployments = [
			{file: "loader-gadget.js", target: "MediaWiki:Gadget-XFDcloser.js"},
			{file: "core-gadget.js", target: `MediaWiki:Gadget-XFDcloser-core${isBeta ? "-beta" : ""}.js`},
			{file: "styles-gadget.css", target: `MediaWiki:Gadget-XFDcloser-core${isBeta ? "-beta" : ""}.css`}
		];

		const api = await Mwn.init({
			apiUrl: apiUrl,
			username: credentials.username,
			password: credentials.password,
			OAuth2AccessToken: credentials.accessToken
		});

		if (credentials.username) {
			console.log(`... logging in as ${credentials.username}  ...`);
		}

		try {
			if (!quick) {
				prompt("> Press [Enter] to start deploying or [ctrl + C] to cancel");
			}
			console.log("--- starting deployment ---");
			for (const deployment of deployments) {
				try {
					let content = fs.readFileSync("./dist/" + deployment.file, "utf8").toString();
					const response = await api.save(deployment.target, content, editSummary);
					const status = response && response.nochange
						? "━ No change saving"
						: "✔ Successfully saved";
					console.log(`${status} ${deployment.file} to ${deployment.target}`);
				} catch (error) {
					console.log(`✘ Failed to save ${deployment.file} to ${deployment.target}`);
					logError(error);
				}
			}
			console.log("--- end of deployment ---");
		} catch (error) {
			logError(error);
		}
	}
}

deploy(config);
