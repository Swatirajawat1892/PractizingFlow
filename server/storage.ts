// Minimal storage adapter used by apiKeyAuth middleware.
// This app primarily uses session auth; API key storage is optional.

export const storage = {
  async validateApiKey(_rawKey: string): Promise<{
    valid: boolean;
    key?: any;
    error?: string;
  }> {
    return {
      valid: false,
      error: "API key storage not configured",
    };
  },
};
