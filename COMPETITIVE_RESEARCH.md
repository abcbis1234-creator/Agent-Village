# Competitive research: ChatGPT, Claude, Gemini, DeepSeek

Research date: 2026-11-27. This note records the public product and API patterns that informed the latest Agent Village upgrades. It is based on public documentation and product behavior, not proprietary internals.

## Sources reviewed

- OpenAI: Memory controls, ChatGPT agent safety and takeover, Agents API architecture, Agents SDK guardrails, human review, handoffs, and sessions.
- Anthropic: Claude Agent SDK skills, auto memory, subagents, projects/threads, artifacts, and hosting/session persistence.
- Google: Gemini structured outputs, function calling modes, Interactions API, background execution, and the Deep Research agent.
- DeepSeek: Thinking mode, reasoning content, tool calls, OpenAI/Anthropic-compatible endpoints, and tool search.

Representative links:

- https://help.openai.com/en/articles/8590148-memory-in-chatgpt
- https://help.openai.com/en/articles/11752874-chatgpt-agent
- https://developers.openai.com/api/docs/guides/agents/architecture
- https://developers.openai.com/api/docs/guides/agents/guardrails-approvals
- https://openai.github.io/openai-agents-python/human_in_the_loop/
- https://code.claude.com/docs/en/agent-sdk/skills
- https://code.claude.com/docs/en/memory
- https://code.claude.com/docs/en/sub-agents
- https://code.claude.com/docs/en/claude-projects
- https://code.claude.com/docs/en/agent-sdk/hosting
- https://aistudio.google.com/docs/structured-output
- https://aistudio.google.com/docs/function-calling
- https://aistudio.google.com/docs/interactions-overview
- https://aistudio.google.com/docs/background-execution
- https://aistudio.google.com/docs/deep-research
- https://api-docs.deepseek.com/guides/thinking_mode/
- https://api-docs.deepseek.com/guides/tool_calls/
- https://api-docs.deepseek.com/api/create-chat-completion/

## What each product does well

### ChatGPT

- **Memory is user-manageable**: saved memories, chat-history references, summaries, and controls to review or delete.
- **Long work is resumable**: sessions, cloud environments, background continuation, and progress visibility.
- **Consequential actions pause**: approval points, prompt-injection monitoring, and browser takeover for sensitive input.
- **Delegation is explicit**: subagents and parallel threads keep exploration out of the main context.
- **State is separated from the harness**: hosted, self-hosted, or no environment, with streaming and webhooks.

Agent Village already has durable checkpoints, resume, SSE progress, security review, and an audit trail. The clearest gaps were **user-facing memory controls**, **conversation forking**, and **provider breadth**.

### Claude

- **Skills are filesystem artifacts**: `SKILL.md` files with metadata, loaded only when relevant.
- **Memory is a directory of notes**: an index plus topic files, with explicit user/project scopes.
- **Subagents isolate context**: separate tools, permissions, memory, and summarization.
- **Projects coordinate threads**: shared instructions and memory across parallel workers.
- **Artifacts turn output into inspectable pages**, not just chat text.
- **Sessions can resume or fork**, with durable session stores.

Agent Village already had role prompts and memory, but no **skill discovery** or **forkable conversation state**. Both are now implemented.

### Gemini

- **Structured outputs are schema-first**: JSON Schema, `responseMimeType`, and validation.
- **Function calling has explicit modes**: auto, validated, any, and none.
- **Long-running work is asynchronous**: background interactions, status polling, and stream resume with event IDs.
- **Deep Research plans, searches, reads, and cites** with collaborative planning and optional visualizations.
- **One interaction record contains the full execution history.**

Agent Village already has SSE event IDs, replay, and plan validation. We added the **Gemini streaming provider** and **structured-output request options**; background research jobs remain a backlog item.

### DeepSeek

- **Thinking mode is a first-class toggle** with reasoning effort levels.
- **Reasoning content is streamed separately** from the final answer.
- **Tool calls work in thinking mode**, with reasoning content preserved across turns that carry tools.
- **OpenAI- and Anthropic-compatible endpoints** lower integration cost.
- **Tool search** lets the model discover tools instead of preloading every definition.

Agent Village now supports **DeepSeek through the OpenAI-compatible adapter**, including **reasoning-content streaming**. A reasoning-effort toggle and dynamic tool search remain backlog items.

## Implemented in this upgrade

- **Gemini provider** in `lib/llm.mjs` with native `streamGenerateContent` SSE parsing.
- **DeepSeek provider** through the OpenAI-compatible adapter, including `reasoning_content` deltas.
- **Provider capability metadata** exposed by `/api/providers`.
- **Structured-output request options** (`jsonSchema`, `jsonMode`) and temperature/reasoning-effort passthrough.
- **Filesystem skills** in `lib/skills.mjs`, with `SKILL.md` parsing, task-based ranking, and prompt injection into the planner.
- **Five starter skills** under `skills/`: code review, security review, research brief, town chronicle, and memory curation.
- **Skill APIs**: `GET /api/skills` and `GET /api/skills/:id`.
- **Memory management**: list, edit, export, and forget endpoints, plus safer updates that re-embed and re-check content.
- **Conversation forking** via `POST /api/conversations/:id/fork`.
- **UI event** for selected skills and documentation updates.

## Next competitive backlog

These map to the existing catalog and are the highest-value remaining gaps:

1. **Approval interruption and resume** — pause a run, persist pending approvals, approve/reject, and resume the same run. See ideas 66 and 909.
2. **Background tasks** — accept long-running work, return a task ID, support polling and stream reconnection. See ideas 3 and 1129.
3. **Reasoning-effort UI and policy** — expose low/medium/high/max with per-route limits. See ideas 383 and 964.
4. **Tool search and dynamic discovery** — let agents request tools instead of loading every schema. See ideas 315 and 867.
5. **Artifacts** — publish deliverables as inspectable, versioned pages. See ideas 446 and 737.
6. **Subagent handoffs with isolated context** — delegate exploration and return summaries. See ideas 214 and 239.
7. **Project/thread coordination** — shared instructions and memory across parallel runs. See ideas 406 and 582.
8. **Memory review UI** — browse, pin, correct, and delete memories with provenance. See idea 257.

## Guardrails

- Public docs only; no proprietary implementation details were copied.
- No new runtime dependencies.
- Providers remain behind the server-only seam; browser code never receives keys.
- Skills are read-only filesystem artifacts; they do not grant new tool permissions by themselves.
- Memory edits re-run the secret/injection guard and re-embed changed text.
- Existing path guards, security headers, audit chain, and budget limits are unchanged.
