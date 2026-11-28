export interface QuestionChoice {
  selected: string[];
  custom?: string;
  intent?: 'clarification';
}

export interface UserQuestionAnswer extends QuestionChoice {
  answers?: Array<QuestionChoice & { id: string }>;
}

export interface QuestionField {
  id: string;
  header?: string;
  question: string;
  detail?: string;
  multiSelect?: boolean;
  options: UserQuestionOption[];
}

export interface UserQuestionOption {
  recommended?: boolean;
  label: string;
  description?: string;
}
