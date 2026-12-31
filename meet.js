'use strict';

addEventListener('DOMContentLoaded', (event) =>
{
    if (window.location.pathname.startsWith('/admin'))
        admin();
    else
    {
        chooser()
    }
});

function admin()
{
    const remoteStorage = new RemoteStorage({logging: true, cache: false});
    console.log(remoteStorage);

    remoteStorage.access.claim('meet.tiny.frl', 'rw');

    const widget = new Widget(remoteStorage);
    widget.attach()

}

function chooser()
{
    // URLs are of the form /<webfinger address>/<meet-id> (if there is an internal slash)
    // Get the webfinger address from the url

    let pnsplit = window.location.pathname.split('/');
    let wfaddress = pnsplit[1]
    link = pnsplit[2]
    console.log(wfaddress, link)

    // Get the meet id
}