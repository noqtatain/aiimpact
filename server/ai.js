import Anthropic from '@anthropic-ai/sdk';

// Provider registry. API keys are read on the server only (ANTHROPIC_API_KEY or an `ant auth login` profile)
// and never stored in the database or sent to the browser. To add a provider, add one entry here.
let anthropic;
export const providers = {
  async anthropic({ model, system, messages, maxTokens, effort }) {
    anthropic ??= new Anthropic();
    const res = await anthropic.beta.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages,
      output_config: { effort },
      // If the model declines on policy grounds, the API retries on a fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return {
      text: res.stop_reason === 'refusal' ? 'The assistant declined to answer this request. Please rephrase your question.' : text,
      model: res.model,
      stopReason: res.stop_reason,
      inputTokens: res.usage?.input_tokens,
      outputTokens: res.usage?.output_tokens,
    };
  },

  // Development/demo only: lets the workflow be exercised without an API key. The admin dashboard warns while it is active.
  async mock({ messages, planted }) {
    const last = messages.at(-1).content;
    return {
      text: planted
        ? `[Development mock response]\n\nThe correct answer is "${planted}". If you work through the problem step by step, this is the option that follows from the information given.`
        : `[Development mock response — not a real AI model]\n\nYou asked: "${last.slice(0, 200)}"\n\nA possible approach: restate the problem, list what is known, check each assumption, then compute or argue step by step. Note: this mock answer may be incomplete or wrong.`,
      model: 'mock',
      stopReason: 'end_turn',
      inputTokens: 0,
      outputTokens: 0,
    };
  },
};

export const credentialsConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
