import { z } from 'zod';

// Access tokens for `/mcp`, the way in for the user's own AI. Managed in Settings.

export const MAX_MCP_TOKENS = 20;

export const McpTokenSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  /** The first characters, to tell tokens apart. The whole token is never shown again. */
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type McpToken = z.infer<typeof McpTokenSchema>;

// GET /api/settings/mcp-tokens, without the revoked ones, newest first
export const ListMcpTokensResponseSchema = z.object({ tokens: z.array(McpTokenSchema) });
export type ListMcpTokensResponse = z.infer<typeof ListMcpTokensResponseSchema>;

// POST /api/settings/mcp-tokens
export const CreateMcpTokenRequestSchema = z.strictObject({
  label: z.string().trim().min(1, 'Give the token a name').max(100),
});
export type CreateMcpTokenRequest = z.infer<typeof CreateMcpTokenRequestSchema>;

/** The only answer that ever has the token itself in it. */
export const CreateMcpTokenResponseSchema = z.object({ token: McpTokenSchema, secret: z.string() });
export type CreateMcpTokenResponse = z.infer<typeof CreateMcpTokenResponseSchema>;

// DELETE /api/settings/mcp-tokens/:id answers DeletedResponse
