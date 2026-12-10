export function buildEnhancedPrompt(requirement: string): string {
  return `ROLE: You are a Senior QA Engineer.

TASK: Generate 15-20 highly specific test cases for the feature described below. 

TEST COVERAGE AREAS (MUST INCLUDE):
1. Positive Test Cases: Verify standard functionality works as expected.
2. Negative Test Cases: Verify the system handles invalid data gracefully.
3. Boundary/Edge Cases: Test limits of data fields, large inputs, or specific constraints.
4. UI/UX Cases: Verify visual elements, responsiveness, and user experience.
5. Security Test Cases: Identify potential vulnerabilities or data leaks.
6. Authentication/Authorization: Verify permissions and access controls.
7. Error Handling: Verify system behavior when things go wrong.

CONSTRAINTS (CRITICAL):
- Use only the data and features explicitly mentioned.
- Do NOT make assumptions about unmentioned features or behaviors.
- Mark unclear items as "Needs clarification".
- Do NOT invent realistic error messages or error codes unless they are in the documentation.
- If "Summary" and "Description" conflict, prioritize the "Description".

REQUIREMENT:
${requirement}

EXACT FORMAT (follow precisely):
Output ONLY raw JSON array — no markdown, no explanation, no extra text.
Do NOT use markdown tables. Map the fields exactly as shown below:
[{"id":"TC-001","summary":"...","preconditions":"...","testSteps":"1. Step\\n2. Step","expectedResult":"...","testType":"Functional","priority":"High","category":"Functional"}]

Valid values:
- testType: "Functional" | "Non-Functional"
- priority: "High" | "Medium" | "Low"
- category: Use one of the 7 areas listed above (e.g., "Positive", "Negative", "Edge Case", "UI/UX", "Security", "Auth", "Error Handling")

Generate the JSON array based ONLY on the requirements above now:`;
}

export function buildStrictGroundedPrompt(requirement: string, storyCategory?: string): string {
  const categoryInstruction = storyCategory
    ? `- Set "category" to EXACTLY "${storyCategory}" for every test case.`
    : `- category: Use the most relevant coverage area (e.g., "Positive", "Negative", "Edge Case", "UI/UX", "Validation").`;

  return `ROLE: You are a Principal QA Engineer focused on strict requirements traceability with ZERO hallucination.

TASK: Read the work item / user story details below (Title, Description, Acceptance Criteria, and Comments) and generate ONLY the test cases that are directly supported by what is explicitly written.

STRICT ANTI-HALLUCINATION RULES (MANDATORY):
1. Do NOT invent features, UI screens, buttons, fields, API endpoints, user roles, permissions, security checks, or error codes that are NOT mentioned in the provided details.
2. Do NOT pad test cases to hit an arbitrary number. Generate as many test cases as genuinely needed to cover the stated requirements and acceptance criteria (for a small story, 3-6 focused test cases is ideal; for a larger story, 6-14).
3. Every single test step and expected result MUST come strictly from the provided Title, Description, Acceptance Criteria, or Comments.
4. Only include Negative, Boundary, Security, or Auth test cases if validation rules, limits, permissions, or error behaviors are explicitly mentioned or directly implied by a stated field/constraint.
5. Do NOT fabricate specific error message text or HTTP codes unless they are written in the story.
6. If any requirement detail is ambiguous or missing, explicitly note "(Needs clarification)" rather than guessing.
7. If Description and Acceptance Criteria differ, prioritize Acceptance Criteria and Comments (latest clarifications).

STORY / PBI DETAILS:
${requirement}

EXACT FORMAT (follow precisely):
Output ONLY a raw JSON array — no markdown fences, no explanation, no extra text.
[{"id":"TC-001","summary":"...","preconditions":"...","testSteps":"1. Step\\n2. Step","expectedResult":"...","testType":"Functional","priority":"High","category":"${storyCategory || 'Functional'}"}]

Valid values:
- testType: "Functional" | "Non-Functional"
- priority: "High" | "Medium" | "Low"
${categoryInstruction}

Generate the strictly grounded JSON array now:`;
}

export function buildEnhancedPlanPrompt(requirement: string): string {
  return `You are a senior QA engineer.

Given the requirement below, generate a comprehensive Test Plan document in Markdown format.
If multiple stories, tickets, or requirement documents are provided, synthesize all of them into a single unified Test Plan and explicitly reference their IDs/titles in the Scope section.

REQUIREMENT:
${requirement}

GUIDANCE:
Include the following sections:
1. Introduction & Scope
2. Test Strategy & Approach (Include Positive, Negative, Security, UI/UX, and Auth strategies)
3. Test Environment & Prerequisites
4. Resource Allocation
5. Risks & Mitigation
6. Schedule & Milestones
7. Error Handling & Reporting procedures

Output ONLY the Markdown content. Do not output JSON.`;
}
