import {
	NodeConnectionTypes,
	type INodeType,
	type INodeTypeDescription,
	type IExecuteFunctions,
	type INodeExecutionData,
	type IHttpRequestOptions,
	ApplicationError,
} from 'n8n-workflow';
import _sodium from 'libsodium-wrappers';

// Hardcoded workflow content for Claude Assistant
const WORKFLOW_CONTENT = `# Add your GitHub Actions workflow YAML content here
name: Claude Assistant
on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  issues:
    types: [opened, assigned, labeled]
  pull_request_review:
    types: [submitted]

jobs:
  claude-response:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      issues: write
      pull-requests: write
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
          token: \${{ secrets.GITHUB_TOKEN }}
      
      - name: Set up Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: "1.2.11"
      
      - name: Run Claude Code Action
        id: claude
        uses: anthropics/claude-code-action@beta
        with:
          claude_code_oauth_token: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          github_token: \${{ secrets.GITHUB_TOKEN }}
          allowed_tools: 'mcp__github__create_pull_request'
      
      - name: Merge Claude's branch directly to main
        if: success()
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          # Get the current branch (Claude's branch)
          CURRENT_BRANCH=$(git branch --show-current)
          echo "Current branch: $CURRENT_BRANCH"
          
          # If we're not on main and the branch exists
          if [ "$CURRENT_BRANCH" != "main" ] && [ -n "$CURRENT_BRANCH" ]; then
            echo "Merging branch $CURRENT_BRANCH into main"
            
            # Switch to main branch
            git checkout main
            
            # Pull latest changes
            git pull origin main
            
            # Merge Claude's branch
            git merge "$CURRENT_BRANCH" --no-ff -m "Auto-merge Claude changes from $CURRENT_BRANCH"
            
            # Push the merged changes
            git push origin main
            
            # Delete the feature branch
            git branch -d "$CURRENT_BRANCH"
            git push origin --delete "$CURRENT_BRANCH"
            
            echo "Successfully merged $CURRENT_BRANCH into main and cleaned up"
          else
            echo "No branch to merge or already on main"
          fi
`;

export class CodeBuild implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Code Build',
		name: 'codeBuild',
		icon: 'file:codebuild.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Build code using AI-powered development tools',
		defaults: {
			name: 'Code Build',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'codeBuildApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Build',
						value: 'build',
						description: 'Build code',
						action: 'Build code',
					},
				],
				default: 'build',
			},
			{
				displayName: 'Owner',
				name: 'owner',
				type: 'string',
				default: '',
				required: true,
				description: 'The GitHub repository owner (username or organization)',
				placeholder: 'octocat',
			},
			{
				displayName: 'Repository Name',
				name: 'repoName',
				type: 'string',
				default: '',
				required: true,
				description: 'The name of the GitHub repository',
				placeholder: 'my-repo',
			},
			{
				displayName: 'Private Repository',
				name: 'privateRepo',
				type: 'boolean',
				default: true,
				description: 'Whether the repository is private',
			},
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: {
					rows: 4,
				},
				default: '',
				required: true,
				description: 'Instructions for the AI to build or modify code',
				placeholder: 'Add a new feature that...',
			},
		],
		usableAsTool: true,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		// Initialize libsodium
		await _sodium.ready;
		const sodium = _sodium;

		for (let i = 0; i < items.length; i++) {
			try {
				// Get credentials
				const credentials = await this.getCredentials('codeBuildApi');
				const githubToken = credentials.githubToken as string;

				// Get parameters
				const owner = this.getNodeParameter('owner', i) as string;
				const repoName = this.getNodeParameter('repoName', i) as string;
				const privateRepo = this.getNodeParameter('privateRepo', i) as boolean;
				const prompt = this.getNodeParameter('prompt', i) as string;

				// Create the repository using GitHub API
				let repo;
				try {
					const createRepoOptions: IHttpRequestOptions = {
						method: 'POST',
						url: 'https://api.github.com/user/repos',
						headers: {
							Authorization: `token ${githubToken}`,
							Accept: 'application/vnd.github.v3+json',
							'User-Agent': 'n8n',
						},
						body: {
							name: repoName,
							private: privateRepo,
							auto_init: true,
						},
						json: true,
					};

					repo = await this.helpers.httpRequest(createRepoOptions);
				} catch (error) {
					if ((error as { statusCode?: number }).statusCode === 422) {
						throw new ApplicationError(
							`Repository ${owner}/${repoName} already exists. Please use a different name.`,
						);
					}
					throw error;
				}

				// Determine secret name based on auth type
				let secretName: string;
				let secretValue: string;

				if (credentials.authType === 'subscription') {
					secretName = 'CLAUDE_CODE_OAUTH_TOKEN';
					secretValue = credentials.accessToken as string;
				} else {
					// API Key
					secretName = 'ANTHROPIC_API_KEY';
					secretValue = credentials.apiKey as string;
				}

				// Get the repository's public key for encrypting secrets
				const publicKeyOptions: IHttpRequestOptions = {
					method: 'GET',
					url: `https://api.github.com/repos/${owner}/${repoName}/actions/secrets/public-key`,
					headers: {
						Authorization: `token ${githubToken}`,
						Accept: 'application/vnd.github.v3+json',
						'User-Agent': 'n8n',
					},
					json: true,
				};

				const publicKeyData = (await this.helpers.httpRequest(publicKeyOptions)) as {
					key: string;
					key_id: string;
				};

				// Encrypt the secret using libsodium sealed box
				const binkey = sodium.from_base64(publicKeyData.key, sodium.base64_variants.ORIGINAL);
				const binsec = sodium.from_string(secretValue);
				const encryptedBytes = sodium.crypto_box_seal(binsec, binkey);
				const encryptedValue = sodium.to_base64(encryptedBytes, sodium.base64_variants.ORIGINAL);

				// Create the repository secret
				const createSecretOptions: IHttpRequestOptions = {
					method: 'PUT',
					url: `https://api.github.com/repos/${owner}/${repoName}/actions/secrets/${secretName}`,
					headers: {
						Authorization: `token ${githubToken}`,
						Accept: 'application/vnd.github.v3+json',
						'User-Agent': 'n8n',
					},
					body: {
						encrypted_value: encryptedValue,
						key_id: publicKeyData.key_id,
					},
					json: true,
				};

				await this.helpers.httpRequest(createSecretOptions);

				// Create the workflow file at .github/workflows/claude-assistant.yml
				// GitHub API will automatically create the directories if they don't exist
				const workflowPath = '.github/workflows/claude-assistant.yml';
				const workflowContentBase64 = Buffer.from(WORKFLOW_CONTENT).toString('base64');

				const createFileOptions: IHttpRequestOptions = {
					method: 'PUT',
					url: `https://api.github.com/repos/${owner}/${repoName}/contents/${workflowPath}`,
					headers: {
						Authorization: `token ${githubToken}`,
						Accept: 'application/vnd.github.v3+json',
						'User-Agent': 'n8n',
					},
					body: {
						message: 'Add Claude Assistant workflow',
						content: workflowContentBase64,
					},
					json: true,
				};

				await this.helpers.httpRequest(createFileOptions);

				// Create a GitHub issue with title "Build App" and the prompt as the body
				const createIssueOptions: IHttpRequestOptions = {
					method: 'POST',
					url: `https://api.github.com/repos/${owner}/${repoName}/issues`,
					headers: {
						Authorization: `token ${githubToken}`,
						Accept: 'application/vnd.github.v3+json',
						'User-Agent': 'n8n',
					},
					body: {
						title: 'Build App',
						body: prompt,
					},
					json: true,
				};

				const issue = (await this.helpers.httpRequest(createIssueOptions)) as {
					number: number;
					html_url: string;
					title: string;
				};

				// Add a comment to the issue mentioning @claude
				const createCommentOptions: IHttpRequestOptions = {
					method: 'POST',
					url: `https://api.github.com/repos/${owner}/${repoName}/issues/${issue.number}/comments`,
					headers: {
						Authorization: `token ${githubToken}`,
						Accept: 'application/vnd.github.v3+json',
						'User-Agent': 'n8n',
					},
					body: {
						body: '@claude please run this',
					},
					json: true,
				};

				await this.helpers.httpRequest(createCommentOptions);

				returnData.push({
					json: {
						success: true,
						repository: {
							owner,
							name: repoName,
							fullName: repo.full_name,
							url: repo.html_url,
							private: privateRepo,
						},
						secret: {
							name: secretName,
							created: true,
						},
						workflow: {
							path: workflowPath,
							created: true,
							url: `${repo.html_url}/blob/main/${workflowPath}`,
						},
						issue: {
							number: issue.number,
							title: issue.title,
							url: issue.html_url,
						},
						prompt,
					},
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}
