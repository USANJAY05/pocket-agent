// Small client-side function-call loop shared by the native provider adapters.
// The app validates and executes every call; the model never runs device code.
export async function runToolLoop({
  request,
  execute,
  appendToolResults,
  requireTool = false,
  maxRounds = 5,
  initialConversation = [],
}) {
  let conversation = initialConversation.slice();
  let executed = [];
  const completedCalls = new Set();

  for (let round = 0; round < maxRounds; round += 1) {
    const response = await request(conversation, { requireTool: requireTool && executed.length === 0 });
    const calls = Array.isArray(response.calls) ? response.calls : [];
    if (!calls.length) {
      if (requireTool && executed.length === 0) {
        return {
          text: "The selected model did not request an iOS connector action. Nothing was changed. Choose a model that supports function calling and try again.",
          executed,
          toolRequested: false,
        };
      }
      const finalText = String(response.text || "").trim();
      if (finalText)
        return { text: finalText, executed, toolRequested: executed.length > 0 };

      // Providers can return an empty assistant turn without text or a
      // function call (for example, when a model silently declines tool use).
      // Never let that become a blank message or imply an action was performed.
      if (!executed.length) {
        return {
          text: "The model returned no reply or tool action, so nothing was run. Try again or choose a model that supports tool calling.",
          executed,
          toolRequested: false,
          emptyResponse: true,
        };
      }

      // Some tool-capable model turns finish after returning the function
      // result but omit a user-facing text part. Preserve the real local
      // outcome rather than letting the UI replace it with "No text response".
      const outcome = executed.slice(0, 5).map(({ call, ok, result, error }) => {
        const label = String(call?.name || "Tool action").replace(/_/g, " ");
        if (!ok) return `${label}: ${String(error || "failed").slice(0, 360)}`;
        const raw = String(result == null ? "Completed." : result);
        return `${label}: ${raw.slice(0, 700)}${raw.length > 700 ? "…" : ""}`;
      });
      return { text: outcome.join("\n\n"), executed, toolRequested: true };
    }

    if (response.assistantMessage) conversation.push(response.assistantMessage);
    const results = [];
    for (const call of calls) {
      const signature = `${call.name}:${JSON.stringify(call.arguments || {})}`;
      if (completedCalls.has(signature)) {
        const record = {
          call,
          ok: false,
          error: "This identical action already ran in this request and was not repeated, to prevent duplicate changes.",
        };
        executed.push(record);
        results.push(record);
        continue;
      }
      completedCalls.add(signature);
      try {
        const result = await execute(call);
        const record = { call, ok: true, result };
        executed.push(record);
        results.push(record);
      } catch (error) {
        const record = {
          call,
          ok: false,
          error: String((error && error.message) || "The iOS action failed."),
        };
        executed.push(record);
        results.push(record);
      }
    }
    conversation = appendToolResults(conversation, results, response);
  }

  return {
    text: "The tool sequence reached its safety limit before the model returned a final answer. Check the completed action results below.",
    executed,
    toolRequested: executed.length > 0,
    stoppedAtLimit: true,
  };
}
