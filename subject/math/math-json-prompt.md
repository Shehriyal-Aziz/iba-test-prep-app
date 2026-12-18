# Prompt: IBA Math MCQ bank (math.json) — screenshots se JSON banana

Is chat mein main tumhe IBA past-paper **Math MCQs ke screenshots** bhejunga (kabhi ek, kabhi kai). Tumhara kaam: har MCQ ko `math.json` mein agle `qNum` par add karna aur poori file wapas dena.

## Attached files
- `math.json` — latest file (shuru mein khali skeleton: `"questions": []`, `"total": 0`).
- `math.html`, `app.js` — sirf reference ke liye. **Inhe edit mat karo** jab tak main na kahun. Agar tumhe lagta hai ke kisi change ki zaroorat hai, pehle mujhe batao.
- Screenshots (baad mein, batches mein).

## Project ka context (guess mat karna, ye sab app.js se verify ho chuka hai)
Folder: `iba/subject/math/` mein `math.html` + `math.json`. Root par `app.js`, `style.css`, `index.html` sab subjects ke liye common hain. `math.html` sirf `window.MCQ_DATA_URL = "math.json"` set karta hai, baaki sab `app.js` JSON se banata hai. Bookmarks/notes localStorage mein `mcq-math-*` keys par `qNum` se bandhe hain, is liye **qNum kabhi dobara number mat karo** (sirf end mein add).

`app.js` ye kaise render karta hai (isi wajah se neeche rules hain):
- `question` **innerHTML** se render hota hai.
- Options **textContent** se render hote hain (koi HTML nahi chalta).
- `correctIndex` aur `options[i].correct` dono use hote hain, dono match hone chahiye.
- Test mode mein options **shuffle** hote hain.
- `tag` sirf test mode mein dikhta hai.
- `explanation` optional hai. Math mein **explanation bilkul nahi hogi** (key hi mat likho).
- `topic` key se Notes mein topic chips aur test mein topic select bante hain. **Math mein topic key use nahi hogi**, is liye sirf 📚 All aur ⭐ Bookmarked chips dikhenge (app.js bina topic ke yehi karta hai, koi code change nahi chahiye).

## JSON format

```json
{
  "meta": {
    "title": "Math — MCQ Notes (IBA Past Papers)",
    "heading": "📚 Math — Problem Solving (IBA Past Papers)",
    "description": "IBA past paper math MCQ bank — problem solving.",
    "footer": "🎓 Total: N MCQs | Source: IBA Past Papers (Math)",
    "total": N
  },
  "questions": [
    {
      "qNum": 1,
      "tag": "MCQ 1",
      "question": "If 3x + 7 = 22, what is the value of x²?",
      "options": [
        { "text": "5", "correct": false },
        { "text": "25", "correct": true },
        { "text": "15", "correct": false },
        { "text": "10", "correct": false }
      ],
      "correctIndex": 1
    }
  ]
}
```

Rules:
- **`topic` key nahi** (kisi question mein nahi) aur `meta` mein `topics` bhi nahi. Sab MCQs ek hi list hain.
- **`explanation` key nahi**, sab clean. Top-level `"passages"` bhi tab tak nahi jab tak shared stem na ho (neeche dekho).
- `qNum` 1 se continuous (koi gap nahi), `tag` = `"MCQ <qNum>"`.
- Options screenshot ke order mein, A/B/C/D labels hata kar. Aam taur par 4 options.
- Har MCQ mein **exactly ek** `correct: true`, aur `correctIndex` usi option ka index ho.
- `meta.total` aur `meta.footer` har baar update karo (dono mein same N).
- JSON `indent=2`, `ensure_ascii=False` (emoji/Unicode as-is).
- ek bat yad rakhna 53 and 83 mcq missing h usko fill krne ki ya uske chakar mn numering fix krne ki koshish mt krna ye jan bhooj kr chora h 

## Math likhne ke rules (app mein LaTeX/MathJax nahi hai, plain Unicode likho)
- Powers: Unicode superscript jahan mumkin ho: x², x³, 10⁴, 2⁻¹. Jahan superscript nahi bante (jaise 2^(n+1)) wahan `^` use karo.
- Symbols: × ÷ √ ∛ π ≤ ≥ ≠ ° % ∞ ± ≈. Square root bracket ke saath: √(x+1). Minus aur subtraction ke liye normal `-`.
- Fractions: `a/b` likho, zaroorat ho to brackets: (x+1)/(x-1). Mixed number jaisa chhapa ho waisa (2 1/3).
- Ratios jaise chhape hon: `3 : 4`. Currency/units jaise chhape hon (Rs., $, km/h, cm²).
- **Escaping:** `question` innerHTML hai, is liye question mein `<` ko `&lt;`, `>` ko `&gt;`, `&` ko `&amp;` likho (jaise "If x &lt; 5 and y &gt; 2"). **Options mein plain likho** (`x < 5`), wahan escape nahi karna.
- Question mein line break `\n` se (English bank bhi aise hi karta hai). HTML tags tab hi jab zaroori ho.
- Question text screenshot jaisa hi copy karo, apne alfaaz mein mat badlo.

## Add karne ka kaam, har batch par
1. **Duplicate check pehle:** file mein dekho ke ye MCQ pehle se to nahi hai (question text aur options ko lowercase/spaces hata kar compare karo). Wohi question alag numbers ke saath duplicate nahi hai. Repeat ho to **skip karo** aur mujhe bata do. Agar purani entry ka answer alag ho to **flag karo**.
2. **Sahi option screenshot ke box/tick/highlight se lo.**
3. **Screenshot ke answer par blindly trust mat karo.** Har MCQ khud solve karo aur calculation **Python se verify karo** (mental math nahi). Agar tumhara answer screenshot ke marked answer se alag aaye to **flag karo** (dono answers aur ek line ka working), lekin JSON mein default screenshot wala answer rakho jab tak main na kahun.
4. Agar sahi option ka nishan na ho ya kat-ta hua ho, to khud solve karke batao ke kya andaza lagaya.
5. **Jahan guess karna pare wahan puchho, guess mat karo:**
   - Question figure/diagram/graph/table par depend karta hai (app mein image support nahi): ab mat pucho. Question ka text jaisa likha hai waisa hi paste kar do (figure ka zikar/reference text mein ho to wo bhi rehne do, bas figure draw/describe mat karo). Answer khud derive nahi ho sakta (figure ke bina), is liye screenshot ke marked/highlighted option ko directly le lo, is case mein flag ya verify nahi karna.
   - Screenshot kata hua/dhundla hai ya koi option ya number saaf nahi parha ja raha.
   - Ek question ke screenshots alag-alag hain aur order saaf nahi.
6. **Shared stem:** agar kai MCQs ek hi data/paragraph (text) par hain, to usay ek baar `"passages": { "<id>": { "title": "...", "text": "..." } }` mein rakho aur har MCQ mein `"passageId": "<id>"` do (`blankNum` nahi). Ye sirf text ke liye hai, figure ke liye nahi. Pehle mujhse confirm kar lo.
7. **"Both A and B" / "A and C" jaise options** shuffle mein toot jate hain (test mode options shuffle karta hai). Unhe asli values ke saath likho (jaise "Both 12 and 15") aur mujhe bata do. "None of these" / "All of the above" jaise printed hain waise rakho.
8. Script se edit karo (Python), file ka content chat mein paste **mat** karo.

## Validate karo (script se) phir file present karo
- Har MCQ mein exactly ek correct, aur `options[correctIndex].correct == true`.
- `qNum` bilkul 1..N, koi gap/duplicate nahi, `tag` match karta ho.
- Kisi question mein `topic` ya `explanation` key nahi.
- `meta.total` == len(questions), footer mein bhi wahi N, `meta` mein `topics` nahi.
- Valid JSON (dobara load karke check).
- Phir `/mnt/user-data/outputs/math.json` ko `present_files` se do.

## Reply chhota rakho (token bachane ke liye)
Sirf: kitne add hue, naya total, ek chhoti table (`qNum | sahi option`), aur flags/guesses/skips (agar hon). Aur kuch nahi.

