# Third-party category data

The category snapshots in `common/categories/` and the derived declarative
rules in `web/rules/` combine the pinned sources below. The build normalizes
hostnames to ASCII, removes invalid and duplicate entries, removes explicitly
excluded messaging domains, and removes a child hostname only when its parent
is already present.

## UT1 Blacklists

- Source: https://github.com/olbat/ut1-blacklists
- Revision: `0449ec943d7320c50176110f880cc7a02cc3af60`
- Categories used: dating, gambling, games, and social networks
- License: Creative Commons Attribution-ShareAlike 4.0 International
- License: https://creativecommons.org/licenses/by-sa/4.0/

The complete combined snapshots `common/categories/dating.txt`,
`common/categories/gambling.txt`, `common/categories/gaming.txt`, and
`common/categories/social-networks.txt`, together with their corresponding files
under `web/rules/`, are adapted databases licensed under CC BY-SA 4.0. This
ShareAlike designation applies to each complete listed database and ruleset,
not only to records originating in UT1. UT1 is maintained by Fabrice Prigent at
Toulouse Capitole University and mirrored by Olivier Mengue.

## MIT-licensed sources

- NextDNS Piracy Blocklists, Copyright (c) 2019 NextDNS
  - https://github.com/nextdns/piracy-blocklists
  - Revision `ba633781c489f976b330e4f9e16a3eeaa828c210`
- NextDNS Service Domains, Copyright (c) 2022 NextDNS
  - https://github.com/nextdns/services
  - Revision `4b73ad9798dc4f75842c9e21c1c45b04be524412`
- Sinfonietta Hostfiles, Copyright (c) 2016 Sinfonietta
  - https://github.com/Sinfonietta/hostfiles
  - Revision `62631ce2ee373595bbc187623aa5bb7f7a1ad534`

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
