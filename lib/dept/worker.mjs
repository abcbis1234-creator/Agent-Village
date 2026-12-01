/** Ephemeral. One task. Tuple (model, task, tools, context). No dispatch,
 *  no spawn, no structural capabilities. Garbage-collected on return. */
export async function runWorker({ tuple, pipeline, signal }) {
  const { model, task, tools, context } = tuple;

  const cap = task.maxContextTokens ?? 8000;
  if (context.tokenEstimate > cap) {
    throw new Error(`worker: context ${context.tokenEstimate} exceeds cap ${cap}`);
  }

  const forbidden = tools.filter((t) => ['dispatch','spawn_worker','approve','halt'].includes(t));
  if (forbidden.length) {
    throw new Error(`worker: structural capability in tool set: ${forbidden.join(', ')}`);
  }

  return pipeline({ model, task, tools, context, signal });
}
