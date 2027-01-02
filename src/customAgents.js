import { normalizeMessages } from "./history";

const FORMAT = "PacketAgentProfile";
export const MAX_CUSTOM_AGENTS = 20;
export const MAX_AGENT_SKILLS = 12;
const text = (value, length) => typeof value === "string" ? value.trim().slice(0, length) : "";

export function normalizeAgent(value = {}) {
  return {
    name: text(value.name, 60),
    systemPrompt: text(value.systemPrompt, 6000),
    memory: text(value.memory, 6000),
    mcpTools: Array.isArray(value.mcpTools)
      ? [...new Set(value.mcpTools.filter((name) => typeof name === "string").map((name) => name.slice(0, 100)))].slice(0, 120)
      : [],
    skills: (Array.isArray(value.skills) ? value.skills : []).slice(0, MAX_AGENT_SKILLS)
      .map((skill) => ({
        name: text(skill?.name, 60),
        instructions: text(skill?.instructions, 3000),
        enabled: skill?.enabled !== false,
      }))
      .filter((skill) => skill.name && skill.instructions),
  };
}

export function normalizeAgents(items) {
  const ids = new Set();
  return (Array.isArray(items) ? items : []).slice(0, MAX_CUSTOM_AGENTS).flatMap((item) => {
    if (!item || typeof item.id !== "string" || ids.has(item.id)) return [];
    const profile = normalizeAgent(item);
    if (!profile.name) return [];
    ids.add(item.id);
    return [{
      ...profile,
      id: item.id,
      provider: item.provider === "openrouter" ? "openrouter" : "gemini",
      model: text(item.model, 160),
      speechModel: text(item.speechModel, 160),
      messages: normalizeMessages(item.messages),
    }];
  });
}

export function customAgentPrompt(agent) {
  return [
    `You are the custom agent named ${agent.name}.`,
    agent.systemPrompt,
    agent.memory ? `Memory for this custom agent:\n${agent.memory}` : "",
    ...agent.skills.filter((skill) => skill.enabled)
      .map((skill) => `Skill: ${skill.name}\n${skill.instructions}`),
  ].filter(Boolean).join("\n\n");
}

export function exportAgent(agent, includeMemory = false) {
  const { name, systemPrompt, memory, skills } = normalizeAgent(agent);
  return JSON.stringify({
    format: FORMAT,
    version: 1,
    profile: { name, systemPrompt, skills, ...(includeMemory ? { memory } : {}) },
  }, null, 2);
}

export function importAgent(json) {
  if (typeof json !== "string" || json.length > 300000) throw new Error("Select a valid custom agent file.");
  let value;
  try { value = JSON.parse(json); } catch (_) { throw new Error("The selected file is not valid JSON."); }
  if (value?.format !== FORMAT || value.version !== 1 || !value.profile || Array.isArray(value.profile)) {
    throw new Error("Select a Packet Agent profile file.");
  }
  const agent = normalizeAgent(value.profile);
  if (!agent.name) throw new Error("The custom agent needs a name.");
  return agent;
}
