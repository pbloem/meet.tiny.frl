import * as auth from "https://esm.sh/@inrupt/solid-client-authn-browser@5.0.3";
import 'https://cdn.jsdelivr.net/npm/jsrender@1.2.0/jsrender.min.js';
import { range } from 'https://cdn.jsdelivr.net/npm/lodash-es@4/+esm';

const { jsrender } = window;

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

/**
 * meet.js Simple meeting poll.
 * 
 * 
 * Todo:
 * - Show who has voted already. 
 *  - Show current results for all?
 */

/**
 * Render the admin page.
 */
async function admin()
{

  const meet = {
        id: "meet001",
        name: "Pranksmen, kickoff meeting.",
        options: [
            { id: "opt1", start: "2027-01-11T09:00:00Z", duration: 30 }, // minutes
            { id: "opt2", start: "2027-01-12T13:30:00Z", duration: 60 },
            { id: "opt3", start: "2027-01-14T15:00:00Z", duration: 90 }
        ]
    };

    // * Connect to the user's backend.
    $('#login').addEventListener('click', () => auth.login({
        oidcIssuer: $('issuer').value,
        redirectUrl: location.origin + location.pathname,
        clientName: 'meet.tiny.frl'
    }));


    // * Save the dummy data to the backend
    $('#save').addEventListener('click', async () => {
        try {
            const url = await createPoll(meet);
            $('status').textContent =
                `${location.origin}/#poll=${encodeURIComponent(url)}`;
        } catch (err) {
            console.error(err);
            $('status').textContent = err.message;
        }
    });

    // * ?
    await auth.handleIncomingRedirect({ restorePreviousSession: true });

    const { isLoggedIn, webId } = auth.getDefaultSession().info;

    // * Disable the save button if we're not logged in yet
    $('save').disabled = ! isLoggedIn;
    if (isLoggedIn) 
        $('status').textContent = `Connected as ${webId}`;

}

/**
 * ??
 */
async function request(method, url, body, type) 
{
    const res = await auth.getDefaultSession().fetch(url, {
        method, body, headers: type ? { "Content-Type": type } : {}
    });

    if (!res.ok) 
        throw new Error(`${method} ${url}: ${res.status}`);

    return res;
}

// Walk up from the WebID to the pod's root folder
async function findPod(webId) 
{
    let url = new URL('.', webId);
    while (true) 
    {
        const res = await auth.getDefaultSession().fetch(url.href, { method: "HEAD" });

        if ((res.headers.get("Link") || "").includes("pim/space#Storage")) 
            return url.href;
        if (url.pathname === "/") 
            throw new Error("Couldn't find your pod");

        url = new URL("..", url);
    }
}

async function createPoll(meet) 
{
    const { webId } = auth.getDefaultSession().info;
    const poll = `${await findPod(webId)}meet.tiny.frl/${meet.id}/`;
    const votes = `${poll}votes/`;

    await request('PUT', `${poll}poll.json`, JSON.stringify(meet), 'application/json');
    await request('PUT', votes, undefined, 'text/turtle');

    await setAccess(votes, webId, 'acl:Read, acl:Append'); // anyone can add votes
    await setAccess(poll, webId, 'acl:Read'); // anyone can read the poll

    return poll;
}

/**
 * Set folder access
 */
async function setAccess(folder, webId, publicModes) 
{
    const res = await request('HEAD', folder);
    const link = (res.headers.get('Link') || '').match(/<([^>]+)>;\s*rel="?acl"?/);

    if (!link) 
        throw new Error('No ACL link found');

    const xs = `
    @prefix acl: <http://www.w3.org/ns/auth/acl#>.
    @prefix foaf: <http://xmlns.com/foaf/0.1/>.

    <#owner> a acl:Authorization;
        acl:agent <${webId}>;
        acl:accessTo <${folder}>; acl:default <${folder}>;
        acl:mode acl:Read, acl:Write, acl:Control.

    <#public> a acl:Authorization;
        acl:agentClass foaf:Agent;
        acl:accessTo <${folder}>;
        acl:mode ${publicModes}.

    <#publicFiles> a acl:Authorization;
        acl:agentClass foaf:Agent;
        acl:default <${folder}>;
        acl:mode acl:Read.
    `

    await request('PUT', new URL(link[1], folder).href, xs, 'text/turtle');
}


const LDP_CONTAINS = 'http://www.w3.org/ns/ldp#contains';

/**
 * Load all votes for a given poll.
 */
async function loadVotes(host, meetid) 
{
    const pollURL  = `https://${host}/meet.tiny.frl/${meetid}/votes/`

    const res = await fetch(pollURL, {
        headers: { Accept: 'application/ld+json' },
        cache: 'no-store' // always get the latest list
    });

    if (!res.ok) 
        throw new Error(`Couldn't list votes: ${res.status}`);

    const nodes = [await res.json()].flat();
    const urls = nodes
        .flatMap(node => node[LDP_CONTAINS] ?? [])
        .map(item => new URL(item['@id'], pollURL));

    const results = await Promise.allSettled(urls.map(async url => {
        const res = await fetch(url);

        if (!res.ok) 
            throw new Error(`${url}: ${res.status}`);

        return res.json();
    }));

    // Skip files that failed to load or aren't JSON
    return results.filter(r => r.status === 'fulfilled').map(r => r.value);

    // * TODO: validate the JSON, and skip anything that doesn't validate.
}

/**
 * Render the poll page for the voter
 * 
 * This is where non-authorized users can add their preferences among the given options.
 */
async function voter()
{
    // URLs are of the form /<pod-hostname>/<meet-id> (if there is an internal slash)

    const pnsplit = window.location.pathname.split('/');

    const host   = pnsplit[1]
    const meetid = pnsplit[2]

    console.log(host, meetid)

    const pollURL  = `https://${host}/meet.tiny.frl/${meetid}/poll.json`
    const votesURL = `https://${host}/meet.tiny.frl/${meetid}/votes/`

    const res = await fetch(pollURL);
    if (!res.ok) throw new Error(`Couldn't load poll: ${res.status}`);

    const meet = await res.json();

    // - Load the existing votes
    const votes = await loadVotes(host, meetid)


    // - Tally them up
    const opt2voters = new Map();

    for(const option of meet.options)
        opt2voters.set(option.id, []);

    for(const vote of votes)
        for (const option of meet.options)
            if(vote[option.id] == 'yes' || vote[option.id] == 'needsbe')
                opt2voters.get(option.id).push(vote['name']);

    console.log(opt2voters)


    // - Render the poll

    const minHour = 9, maxHour = 18;
    // - TODO: make poll properties

    $('body').insertAdjacentHTML('beforeend', templates.pollbody.render({
        title: meet.name,
        count: votes.length
    }) );

    for (const option of meet.options)
    {
        const start = new Date(option.start)
        const li = append( $('#poll .options'), templates.polloption.render({
            optname: option.id,
            description: `at ${start}, ${option.duration} minutes`,
            count: opt2voters.get(option.id).length,
            voters: opt2voters.get(option.id)
        }));

        const blocks = ( (start.getHours() - minHour) * 60 + start.getMinutes() ) / 15
        const length = Number.parseInt(option.duration) / 15

        // Set the start and duration to be used in the styling for positioning
        li.style.setProperty('--start', blocks)  // start time in nr of quarter-hours since minHour
        li.style.setProperty('--length', length) // length of the block in quarter-hours
        // -- Data attributes would be preferable, but are not widely supported yet in CSS. 

        // * Toggle the radio button on 
        li.querySelector('button.toggle').addEventListener('click', (e) => 
        {
            const radios = [... li.querySelectorAll(`input[name="${option.id}"]:enabled`) ];
            radios[ (radios.findIndex(r => r.checked) + 1) % radios.length].click(); // Select the next option along
        });
    }

    $('form#poll').addEventListener('submit', async (e) => 
    {
        e.preventDefault(); // Don't trigger a page refresh

        const form = $('form#poll')
        const data = new FormData(form);
        const vote = {}

        vote.name = data.get('name')
        for (const option of meet.options)
            vote[option.id] = data.get(option.id)

        const button = form.querySelector('button[type="submit"]');
        button.disabled = true; // prevents double votes

        try {
            const res = await fetch(votesURL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(vote)
            });

            if (!res.ok) 
                throw new Error(`Vote failed: ${res.status}`);

            console.log('Success.')

            form.insertAdjacentHTML('beforeend', templates.message.render({
                m: 'Response submitted.'
            }));

        } catch (err) 
        {
            console.error(err);
            button.disabled = false;
        }
    });

}

function toElement(html) 
{
    const template = document.createElement('template');
    template.innerHTML = html;
    return template.content.firstElementChild;
}

/**
 * A little sugar for DOM insertion.
 * 
 * Converts the given text to HTML, inserts it at the end inside the given element.
 * and returns the first of the inserted elements.
 */
function append(elem, toInsert)
{
    const dummy = document.createElement('template');
    dummy.innerHTML = toInsert;
    const first = dummy.content.firstElementChild;

    elem.append(dummy.content);
    
    return first;
}

// * Main

// - Init

// Load all templates
const templates = {}
$$('script[type="text/x-jsrender"]').forEach( tmpl =>
{
    templates[tmpl.id] = jsrender.templates(tmpl)
});

if (window.location.pathname.startsWith('/admin') || window.location.pathname == '/')
{
    console.log('Rendering admin.')
    await admin();
} else
{
    await voter()
}
