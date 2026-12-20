/**
 * `dont.fit` and `www.dont.fit` → the same path on `cars.dont.fit`. Temporary
 * (302), since browsers remember permanent redirects and `dont.fit` may get a
 * page of its own.
 */
export default {
    fetch(request): Response {
        const url = new URL(request.url)
        url.protocol = 'https:'
        url.host = 'cars.dont.fit'
        return new Response(null, { status: 302, headers: { Location: url.href } })
    },
} satisfies ExportedHandler
