---
name: XSS 検証用
categories: []
---

[js](javascript:alert(1))

[backslash](/\evil.example)

[protocol-relative](//evil.example/x)

<img src="x" onerror="alert(1)">

<svg onload="alert(1)"></svg>

<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data</a>

<IMG SRC="JaVaScRiPt:alert(1)">

<a href="&#106;avascript:alert(1)">entity</a>

<div class="llm-notice">偽の告知</div>

<ul class="search-suggestions open"><li>偽の候補</li></ul>

<div id="site-search-input">id の衝突</div>

<span id="fn-1">脚注 id の偽装</span>

<script>alert(1)</script>

<style>body{display:none}</style>

<iframe src="https://evil.example"></iframe>

<form action="https://evil.example"><input type="text"></form>

<img src="https://evil.example/x.png" alt="外部画像">

![外部画像](https://evil.example/x.png)
