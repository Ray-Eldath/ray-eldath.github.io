/* global hexo */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let cachedCustomCssHash = null;
function getCustomCssHash() {
    if (cachedCustomCssHash) return cachedCustomCssHash;
    try {
        const cssPath = path.join(hexo.source_dir, 'css', 'custom.css');
        const content = fs.readFileSync(cssPath);
        cachedCustomCssHash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
    } catch {
        cachedCustomCssHash = '0';
    }
    return cachedCustomCssHash;
}

// 1. Use upstream marked-cjk-friendly extension via hexo-renderer-marked's official hook
const markedCjkFriendly = require('marked-cjk-friendly').default;
hexo.extend.filter.register('marked:use', use => {
    use(markedCjkFriendly());
});

// 2. Inject serif prose fonts (with Bitter italic), custom CSS, global APlayer assets & PJAX teardown
hexo.extend.injector.register('head_end', () => {
    return [
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bitter:ital,wght@0,400;0,700;1,400&amp;family=Noto+Serif+SC:wght@400;700&amp;display=swap">',
        '<link rel="stylesheet" href="/css/custom.css?v=' + getCustomCssHash() + '">',
        '<link rel="stylesheet" href="/assets/css/APlayer.min.css">',
        '<script src="/assets/js/APlayer.min.js"></script>',
        '<script>document.addEventListener("hexo:page:before-replace",function(){if(Array.isArray(window.aplayers)){window.aplayers.forEach(function(ap){try{ap.pause();ap.destroy();}catch(e){}});window.aplayers=[];}});</script>'
    ].join('');
}, 'default');

// 2b. Toggle .is-active on .navbar-start in-place during PJAX so M3E's 12px<->24px hover morph never resets/twitches on click
hexo.extend.injector.register('body_end', () => {
    return '<script>(function(){if(typeof window.Pjax!=="function")return;var O=window.Pjax;function P(o){if(o&&o.switches&&!o.switches[".navbar-start"]){o.switches[".navbar-start"]=function(a,b,c){var x=a.querySelectorAll("a.navbar-item"),y=b.querySelectorAll("a.navbar-item");if(x.length&&x.length===y.length&&Array.prototype.every.call(x,function(e,i){return e.getAttribute("href")===y[i].getAttribute("href");})){for(var i=0;i<x.length;i++)x[i].classList.toggle("is-active",y[i].classList.contains("is-active"));this.onSwitch();}else{O.switches.outerHTML.call(this,a,b,c);}};}return new O(o);}P.prototype=O.prototype;Object.assign(P,O);window.Pjax=P;})();</script>';
}, 'default');

// 3. Opt-in MathJax per post (safe merge so other plugins like pjax/prefetch/gallery stay intact)
hexo.extend.filter.register('template_locals', locals => {
    if (locals.page && locals.page.mathjax === true) {
        locals.config = Object.assign({}, locals.config, {
            plugins: Object.assign({}, locals.config.plugins, { mathjax: true })
        });
    }
    return locals;
}, 20);

// 4. Cache paths of posts that explicitly opt into `show_updated: true` once per build
let cachedShowUpdatedPaths = null;
hexo.extend.filter.register('generateBefore', () => {
    cachedShowUpdatedPaths = null;
    cachedCustomCssHash = null;
});

function getShowUpdatedPaths() {
    if (cachedShowUpdatedPaths) {
        return cachedShowUpdatedPaths;
    }
    const allowed = new Set();
    const posts = hexo.locals.get('posts');
    if (posts) {
        posts.forEach(post => {
            if (post.show_updated === true && post.path) {
                allowed.add('/' + post.path.replace(/^\/+/, ''));
            }
        });
    }
    cachedShowUpdatedPaths = allowed;
    return allowed;
}

// 5. Minimal HTML post-processing without editing upstream theme templates
hexo.extend.filter.register('after_render:html', (html, data) => {
    // 5a. Drop Noto Sans SC from M3E's font URL so Chinese UI uses fast native system sans-serif
    html = html.replace(/&amp;family=Noto\+Sans\+SC:wght@100\.\.900/g, '');

    // 5a2. Inject Cloudflare Turnstile sitekey into Waline.init without editing theme source
    html = html.replace(
        /(Waline\.init\(\{\s*el:\s*'#waline-thread',)/,
        "$1\n            turnstileKey: '0x4AAAAAAHHk5gQ5JG_FT-lc',"
    );

    // 5b. Remove per-page APlayer assets (loaded once globally in head_end for PJAX)
    html = html.replace(/<link[^>]*class="aplayer-style-marker"[^>]*>/g, '');
    html = html.replace(/<script[^>]*class="aplayer-script-marker"[^>]*><\/script>/g, '');

    // 5c. Show word count only (strip estimated reading time prefix and wrapper parens)
    html = html.replace(
        /(<span class="level-item">)[^<]*?\(([^()]*字)\)(<\/span>)/g,
        '$1$2$3'
    );

    // 5d. Match legacy footer copyright format (period outside <a> tag)
    html = html.replace(
        /<span>&copy; (\d{4}) ([^<]+)<\/span>(?:\s|\u00a0|&nbsp;)+Powered by (<a [^>]+>Hexo<\/a>)(?:\s|\u00a0|&nbsp;)+&amp;(?:\s|\u00a0|&nbsp;)+(<a [^>]+>)Icarus(<\/a>)/,
        '<span>&copy;$1. $2</span>.&nbsp;Powered by $3&nbsp;&amp;&nbsp;$4Icarus$5.'
    );

    // 5e. Keep "更新" timestamp only on posts with `show_updated: true` (both index & post pages)
    const allowedUpdated = getShowUpdatedPaths();
    const updatedSpanRe = /<span class="level-item"><time dateTime="[^"]*" title="[^"]*">[^<]*<\/time>更新<\/span>/;
    if (data && data.page && data.page.layout === 'post') {
        if (data.page.show_updated !== true) {
            html = html.replace(updatedSpanRe, '');
        }
    } else {
        html = html.replace(/<article class="card-content article[\s\S]*?<\/article>/g, block => {
            if (!updatedSpanRe.test(block)) {
                return block;
            }
            const linkMatch = block.match(/<(?:h1|p) class="title[^"]*"><a [^>]*href="([^"]+)"/);
            if (linkMatch && allowedUpdated.has(linkMatch[1])) {
                return block;
            }
            return block.replace(updatedSpanRe, '');
        });
    }

    return html;
});
