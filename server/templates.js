export const TEMPLATES = [
  {
    id: 'classic',
    name: 'Classic Resume',
    description: 'Clean single-column resume with a subtle blue accent.',
    content: String.raw`%-------------------------------------------
%  Classic one-page resume
%-------------------------------------------
\documentclass[11pt,a4paper]{article}

\usepackage[margin=0.75in]{geometry}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{hyperref}
\usepackage{xcolor}
\usepackage{parskip}

\definecolor{accent}{HTML}{1F4E79}
\hypersetup{colorlinks=true, urlcolor=accent, linkcolor=accent}
\pagestyle{empty}
\setlength{\parindent}{0pt}

\titleformat{\section}{\large\bfseries\color{accent}}{}{0em}{}[\vspace{-0.55em}\rule{\textwidth}{0.6pt}]
\titlespacing*{\section}{0pt}{1.0em}{0.45em}

\newcommand{\entry}[4]{%
  \textbf{#1} \hfill #2 \\
  \textit{#3} \hfill \textit{#4}%
}

\setlist[itemize]{leftmargin=1.2em, itemsep=1pt, topsep=2pt, parsep=0pt}

\begin{document}

\begin{center}
  {\Huge\bfseries Your Name}\\[4pt]
  {\large Software Engineer}\\[6pt]
  \small
  \href{mailto:you@example.com}{you@example.com} \quad\textbullet\quad
  +1 (555) 000-0000 \quad\textbullet\quad
  \href{https://github.com/yourhandle}{github.com/yourhandle} \quad\textbullet\quad
  \href{https://linkedin.com/in/yourhandle}{linkedin.com/in/yourhandle}
\end{center}

\section*{Summary}
Software engineer focused on building reliable, user-friendly products. Experienced
across the full stack, from database design to polished interfaces. Comfortable
leading projects end to end and collaborating closely with design and product.

\section*{Experience}

\entry{Company Name}{City, Country}{Senior Software Engineer}{Jan 2022 -- Present}
\begin{itemize}
  \item Led the design and delivery of a platform feature used by 50k+ monthly users.
  \item Reduced API p95 latency by 40\% by introducing caching and query optimization.
  \item Mentored three engineers and established the team's code review guidelines.
\end{itemize}

\entry{Previous Company}{City, Country}{Software Engineer}{Jun 2019 -- Dec 2021}
\begin{itemize}
  \item Built and shipped the customer dashboard using React and TypeScript.
  \item Automated the release pipeline, cutting deploy time from 45 to 8 minutes.
\end{itemize}

\section*{Projects}

\textbf{Project Name} \hfill \href{https://github.com/yourhandle/project}{github.com/yourhandle/project}\\
A short description of what the project does, the problem it solves, and the
technologies you used. \textit{(React, Node.js, PostgreSQL)}

\section*{Education}

\entry{University Name}{City, Country}{B.Sc. in Computer Science}{2015 -- 2019}

\section*{Skills}
\textbf{Languages:} JavaScript, TypeScript, Python, Go, SQL\\
\textbf{Frameworks:} React, Node.js, Express, Next.js\\
\textbf{Tools:} Git, Docker, PostgreSQL, AWS, Figma

\end{document}
`,
  },
  {
    id: 'cover-letter',
    name: 'Cover Letter',
    description: 'Matching cover letter layout for job applications.',
    content: String.raw`%-------------------------------------------
%  Cover letter
%-------------------------------------------
\documentclass[11pt,a4paper]{article}

\usepackage[margin=1in]{geometry}
\usepackage{hyperref}
\usepackage{xcolor}
\usepackage{parskip}

\definecolor{accent}{HTML}{1F4E79}
\hypersetup{colorlinks=true, urlcolor=accent, linkcolor=accent}
\pagestyle{empty}
\setlength{\parindent}{0pt}

\begin{document}

\begin{flushright}
  Your Name\\
  \href{mailto:you@example.com}{you@example.com}\\
  +1 (555) 000-0000\\
  \today
\end{flushright}

\vspace{1.5em}

\noindent
Hiring Manager\\
Company Name\\
Company Address

\vspace{1.5em}

\noindent Dear Hiring Manager,

\vspace{0.75em}

I am writing to express my interest in the Software Engineer position at Company
Name. With several years of experience building web applications end to end, I
am excited by the opportunity to contribute to your team.

\vspace{0.75em}

In my current role, I lead the development of features that serve thousands of
users, partnering with designers and product managers to turn ideas into
shipped software. I care deeply about maintainable code, thoughtful interfaces,
and measurable outcomes. One recent project reduced page load time by 40\% and
increased weekly active users by 15\%.

\vspace{0.75em}

I would welcome the chance to bring this same focus to Company Name. Thank you
for your time and consideration --- I look forward to hearing from you.

\vspace{1.5em}

\noindent Sincerely,\\
Your Name

\end{document}
`,
  },
  {
    id: 'blank',
    name: 'Blank Document',
    description: 'A minimal LaTeX document to start from scratch.',
    content: String.raw`\documentclass[11pt,a4paper]{article}

\usepackage[margin=1in]{geometry}
\usepackage{hyperref}
\usepackage{xcolor}

\begin{document}

Hello, world!

\end{document}
`,
  },
]

export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id)
}
