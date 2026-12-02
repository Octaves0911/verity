# AI guardrails

- AI explains and suggests. It never commits, merges, reverts or edits cells on its own.
- Every AI output is labeled as AI-generated, and any change it proposes needs a human click.
- Prompts contain only the computed diff and cited cells.
- Numbers in AI text are checked against the diff. Numbers that do not appear in the diff are stripped or flagged.
- If the AI service is unavailable or disabled, every non-AI feature works and templated summaries replace narration.
- Support a redaction mode that masks cell values before they leave the device.
