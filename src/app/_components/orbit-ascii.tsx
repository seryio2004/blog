const ORBIT_ASCII_LINES = [
  "                                                               ..,,,:::::,..",
  "                                     .,:i1111i;:.   .,,:;i1tfLLCCCCCCCCLLCCCLf1;",
  "                                 :tL08@@880Cfi:,,..:1fG088@@@@@@@@@@@880GCftGGCCf.",
  "                              ;L8@@@@@0CL1;.     .....:tLftttttttfLG08@@@@@f:GLfC,",
  "                            10@@@@@80Cf1;................,     ..,,;LG8@@@@fiCfLi",
  "                          ,G@@@@@@8GLt;,...............,,::         ,;tG@8f1Lft,",
  "                         ;8@@@@@@0Cf1:..................,,..            itfL1:",
  "                     ,;tC@@@@@@@0Lti,.....,,,,,.,.,,.....   .     ..  .:tfi.",
  "                 .;1fC08@@@@@@@0Lt;,.,,,,,,,,,,,,,,,...     .    ..:i1ti;:",
  "              ,itLC08@8LG@@@@@8Cfi:,,,,,,:::::::,,..       .,:;iitfti:",
  "           ,1fLCG8@8C1;.:@@@@@0Lt;,,,:::::::,,..    .,;itfLCCCLf1;.",
  "         ;fLLC0@@8L;,.   t@@@@0C1:,,,,,,...  ..,;1LG08800GLf1:.",
  "       ifCfL0@@8Gt,:,.    1@@@Gf;.    ..,:i1fC08888GCLf1;,.",
  "     ,fLC1L@@@@0Ct:,,..    :C0Cf1:;i1fLG088880GCLt1;:.",
  "    .LLCG,G@@@@@80GLfftttffffG0008888880GCLf1i:,.",
  "    .LLCGL1fG088@@@@@@@@@8888000GGCLfti;:..",
  "     .1fLCGCLLLCCCCCCCCLLLfft1i;:,..",
  "        ..,:;iii;;;;::,,..",
] as const;

type Tone = "space" | "dim" | "mid" | "hi";

function charTone(ch: string): Tone {
  if (ch === " ") return "space";
  if ("08@".includes(ch)) return "hi";
  if ("tfLCG".includes(ch)) return "mid";
  return "dim";
}

function splitRuns(line: string): Array<{ tone: Tone; text: string }> {
  const runs: Array<{ tone: Tone; text: string }> = [];
  for (const ch of line) {
    const tone = charTone(ch);
    const last = runs[runs.length - 1];
    if (last && last.tone === tone) {
      last.text += ch;
    } else {
      runs.push({ tone, text: ch });
    }
  }
  return runs;
}

export function OrbitAscii() {
  return (
    <pre className="hero-terminal__ascii" aria-hidden="true">
      {ORBIT_ASCII_LINES.map((line, lineIndex) => (
        <span key={lineIndex} className="hero-terminal__ascii-line">
          {splitRuns(line).map((run, runIndex) =>
            run.tone === "space" ? (
              run.text
            ) : (
              <span key={runIndex} className={`hero-terminal__ascii-${run.tone}`}>
                {run.text}
              </span>
            ),
          )}
        </span>
      ))}
    </pre>
  );
}
