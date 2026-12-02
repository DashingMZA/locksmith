import { expect, test } from "vitest";
import { story, TOOLS } from "./policy";

const slack = TOOLS[2];

test("a tool in the policy goes out, one outside it is refused", () => {
  const open = story(slack, true);
  expect(open.steps[2].name).toBe("The call goes out");
  expect(open.call).toContain("slack.com");
  expect(open.answer).toContain("200 OK");

  const shut = story(slack, false);
  expect(shut.steps[1].text).toContain("is not in");
  expect(shut.steps[2].name).toBe("The call is refused");
  expect(shut.answer).toContain("refused");
  // The call the agent makes is the same either way: only the answer changes.
  expect(shut.call).toBe(open.call);
});
