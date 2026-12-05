// HTTP helpers shared by the controllers of both plugins.

export const errorText = (error) => (error instanceof Error ? error.message : String(error));

/** Reads and drops the body so the connection can be reused. */
export const drain = async (response) => {
  try {
    await response.arrayBuffer?.();
  } catch {
    // nothing to do: the status is what matters
  }
};
