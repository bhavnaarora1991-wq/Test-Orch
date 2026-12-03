export interface TestCase {
  id: string;
  summary: string;
  preconditions: string;
  testSteps: string;
  expectedResult: string;
  actualResult?: string;
  testType: 'Functional' | 'Non-Functional';
  priority: 'High' | 'Medium' | 'Low';
  category: string;
}
