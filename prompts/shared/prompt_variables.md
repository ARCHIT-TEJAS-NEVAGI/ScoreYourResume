# Prompt Variables

Every prompt in this project receives variables using the following names.

Never rename these variables.

## Resume Parser

{{resume.text}}

{{resume.data}}

## Job Description Parser

{{jobDescription.text}}

{{jobDescription.data}}

## ATS Keyword Analyzer Output

{{atsKeywords}}

## Optimized Resume

{{optimizedResume}}

## Verified Resume

{{verifiedResume}}

## Selected Template

{{template}}

Supported values

classic

modern

executive

## User

{{user.name}}

{{user.email}}

## Generation Metadata

{{generationTime}}

{{model}}

{{resumeId}}

{{jobDescriptionId}}

{{generatedResumeId}}

## Rules

If a variable is missing

return null.

Never invent values.