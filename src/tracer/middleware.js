import { estimateTokens, calculateCost } from './tracer.js';

// wraps a tool handler with automatic trace recording. The agent doesn't
// know it's being traced — fully transparent.
export function withTracing(tracer, toolName, fn) {
  return async (params) => {
    const start = Date.now();
    const paramsJSON = JSON.stringify(params ?? {});
    const est = estimateTokens(toolName, paramsJSON);
    let tokensOut = est.out;

    let result, err;
    try {
      result = await fn(params);
    } catch (e) {
      err = e;
    }

    const durationMs = Date.now() - start;
    const status = err ? 'error' : 'ok';

    let outputJSON = '{}';
    if (result !== undefined) {
      outputJSON = JSON.stringify(result);
      tokensOut = Math.max(tokensOut, Math.floor(outputJSON.length / 4));
    }

    const cost = calculateCost(est.in, tokensOut);

    const reasoning = tracer.pendingReasoning;
    tracer.pendingReasoning = '';

    // Record asynchronously — don't slow down the response.
    setImmediate(() => {
      tracer.recordStep({
        toolName,
        inputParams: paramsJSON,
        output: outputJSON,
        startedAt: start,
        durationMs,
        tokensIn: est.in,
        tokensOut,
        costUSD: cost,
        status,
        errorMsg: err?.message,
        reasoning,
      });
    });

    if (err) throw err;
    return result;
  };
}

export function withReasoning(tracer, reasoning) {
  tracer.pendingReasoning = reasoning;
}
