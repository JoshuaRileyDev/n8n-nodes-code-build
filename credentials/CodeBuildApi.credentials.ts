import type {
    IAuthenticateGeneric,
    Icon,
    ICredentialType,
    INodeProperties,
} from 'n8n-workflow';

export class CodeBuildApi implements ICredentialType {
	name = 'codeBuildApi';

	displayName = 'Code Build API';

	icon: Icon = 'file:../icons/codebuild.svg';

	documentationUrl = 'https://docs.anthropic.com/en/api/getting-started';

	properties: INodeProperties[] = [
		{
			displayName: 'GitHub Token',
			name: 'githubToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Your GitHub personal access token',
		},
		{
			displayName: 'Provider',
			name: 'provider',
			type: 'options',
			options: [
				{
					name: 'Claude Code',
					value: 'claudeCode',
				},
			],
			default: 'claudeCode',
			description: 'The AI provider to use for code builds',
		},
		{
			displayName: 'Authentication Type',
			name: 'authType',
			type: 'options',
			options: [
				{
					name: 'API Key',
					value: 'apiKey',
				},
				{
					name: 'Subscription',
					value: 'subscription',
				},
			],
			default: 'apiKey',
			description: 'Whether to use API key or subscription authentication',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			displayOptions: {
				show: {
					authType: ['apiKey'],
				},
			},
			description: 'Your Claude API key',
		},
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			displayOptions: {
				show: {
					authType: ['subscription'],
				},
			},
			description: 'Your Claude subscription access token',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {},
	};

	test = {
		request: {
			url: 'https://api.github.com/user',
			headers: {
				Authorization: 'token {{$credentials.githubToken}}',
				'User-Agent': 'n8n',
			},
		},
	};
}
