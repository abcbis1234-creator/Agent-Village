// A2A agent card (spec v1.0 shape, trimmed to the fields we serve).
// Published at /.well-known/agent-card.json so other agents can discover the
// village and call it over JSON-RPC at /a2a.

export function agentCard({ baseUrl = 'http://127.0.0.1:3000', videoEnabled = false } = {}) {
  const skills = [
    { id: 'orchestrate', name: 'Multi-agent orchestration', description: 'Plan, execute tools, verify, critique, and answer with a provider-neutral 8-role pipeline.', tags: ['agents', 'orchestration', 'research'], examples: ['Summarize this week in AI agent research'] },
    { id: 'memory', name: 'Memory', description: 'Remember and recall facts with decay, reflection, and provenance.', tags: ['memory', 'rag'], examples: ['Remember that the launch is on Friday'] },
    { id: 'route', name: 'Risk-aware model routing', description: 'Pick a cost/complexity tier for a task.', tags: ['routing', 'cost'], examples: ['Route this draft to the cheapest capable model'] },
  ];
  if (videoEnabled) {
    skills.push({
      id: 'video-edit',
      name: 'Agentic video editing',
      description: 'Turn a brief and/or clips into a 1080p+ timeline and render an MP4 for TikTok/YouTube, with post-render verification.',
      tags: ['video', 'editing', 'creative', 'ffmpeg'],
      examples: ['Make a 20s TikTok edit from these clips', 'Turn this brief into a YouTube short'],
    });
  }
  return {
    protocolVersion: '1.0',
    name: 'Agent Village',
    description: 'Zero-dependency multi-agent village with an 8-role pipeline, memory, security gate, and optional creative video studio.',
    url: `${baseUrl}/a2a`,
    preferredTransport: 'JSONRPC',
    version: '3.1.0',
    capabilities: { streaming: true, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills,
  };
}
