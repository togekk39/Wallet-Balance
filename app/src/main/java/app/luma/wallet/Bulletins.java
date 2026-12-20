package app.luma.wallet;

import java.io.IOException;
import java.net.URL;
import java.net.URLEncoder;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Only public network names, stock tickers and source IDs enter this transport. No custom URLs,
 * search terms, request bodies, wallet settings or credentials are accepted. */
final class Bulletins {
    private static final String SNAPSHOT = "{\"query\":\"{ proposals(first: 12, orderBy: \\\"created\\\", orderDirection: desc, where: {space: \\\"arbitrumfoundation.eth\\\", state: \\\"active\\\"}) { id title start end } }\"}";
    private static String news(String label) throws IOException {
        return "https://news.google.com/rss/search?q="+URLEncoder.encode(label,"UTF-8")+
            "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant";
    }

    static String source(String key) throws IOException {
        String[] keys=key.split(":",-1);
        if (keys.length==3 && "stock".equals(keys[0]) && "news".equals(keys[2]) &&
                keys[1].matches("[A-Z]{1,6}(-[A-Z])?")) {
            String ticker=keys[1];
            // Short symbols such as A and ON also match ordinary words.
            if (ticker.length()<=2)
                return news("\""+ticker+"-US\" OR \"NYSE:"+ticker+"\" OR \"NASDAQ:"+ticker+"\"");
            return news("\""+ticker+"\" (美股 OR 股價 OR 財報 OR ETF)");
        }
        if (keys.length!=2) throw new IOException();
        String label, node=null, forum=null, project, proposals=null;
        switch(keys[0]) {
            case "solana":
                label="Solana SOL"; project="anza-xyz/agave";
                forum="forum.solana.com"; proposals="solana-foundation/solana-improvement-documents"; break;
            case "ethereum":
                label="Ethereum ETH"; project="ethereum/go-ethereum";
                forum="ethereum-magicians.org"; proposals="ethereum/EIPs"; break;
            case "arbitrum":
                label="Arbitrum ARB"; project="OffchainLabs/nitro"; forum="forum.arbitrum.foundation"; break;
            case "tia":
                label="Celestia TIA"; project="celestiaorg/celestia-app"; node="celestia-api.polkachu.com"; break;
            case "sei":
                label="Sei Network SEI"; project="sei-protocol/sei-chain"; node="rest.sei-apis.com"; break;
            case "osmosis":
                label="Osmosis OSMO"; project="osmosis-labs/osmosis"; node="lcd.osmosis.zone"; break;
            case "ux":
                label="\"UX Chain\" OR \"Umee\" blockchain"; project="umee-network/umee"; node="umee-api.polkachu.com"; break;
            default: throw new IOException();
        }
        switch(keys[1]) {
            case "news": return news(label);
            case "releases": return "https://api.github.com/repos/"+project+"/releases?per_page=5";
            case "sgp":
                if ("solana".equals(keys[0]))
                    return "https://api.github.com/repos/solana-foundation/solana-governance-proposals/contents/proposals";
                break;
            case "forum": if (forum!=null) return "https://"+forum+"/latest.rss"; break;
            case "drafts": if (proposals!=null) return "https://api.github.com/repos/"+proposals+"/pulls?per_page=10"; break;
            case "votes":
                if ("arbitrum".equals(keys[0])) return "https://hub.snapshot.org/graphql";
                if (node!=null) return "https://"+node+"/cosmos/gov/"+
                    ("sei".equals(keys[0])?"v1beta1":"v1")+"/proposals?proposal_status=2";
                break;
            case "fallback":
                if ("ux".equals(keys[0])) return "https://umee.api.kjnodes.com/cosmos/gov/v1beta1/proposals?proposal_status=2";
                if (node!=null) return "https://"+node+"/cosmos/gov/v1beta1/proposals?proposal_status=2";
                break;
        }
        throw new IOException();
    }

    static String read(String key, boolean chainsAllowed, boolean stockNewsAllowed) throws Exception {
        if (!(key.startsWith("stock:") ? stockNewsAllowed : chainsAllowed)) throw new IOException();
        HttpsURLConnection c=(HttpsURLConnection)new URL(source(key)).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(12000);
            c.setRequestProperty("User-Agent","Luma/1.8.0 (Android)");
            if ("arbitrum:votes".equals(key)) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");
                try(java.io.OutputStream out=c.getOutputStream()) { out.write(SNAPSHOT.getBytes(UTF_8)); }
            }
            if (c.getResponseCode()!=200) throw new IOException();
            return MainActivity.text(c.getInputStream(),2*1024*1024);
        } finally { c.disconnect(); }
    }

    // Only launch canonical public pages, never URLs from proposal metadata or
    // an arbitrary domain from a news feed. The app's WebView stays local.
    static boolean canOpen(String s) {
        if (!s.startsWith("https://") || s.length()>2048) return false;
        String path=s.substring(8);
        return path.matches("news\\.google\\.com/rss/articles/[a-zA-Z0-9_-]{6,1900}(\\?oc=5)?")
            || path.matches("(forum\\.solana\\.com|ethereum-magicians\\.org|forum\\.arbitrum\\.foundation)/t/[1-9][0-9]{0,11}")
            || path.matches("github\\.com/(ethereum/EIPs|solana-foundation/solana-improvement-documents)/pull/[1-9][0-9]{0,9}")
            || path.matches("github\\.com/(anza-xyz/agave|ethereum/go-ethereum|OffchainLabs/nitro|celestiaorg/celestia-app|sei-protocol/sei-chain|osmosis-labs/osmosis|umee-network/umee)/releases/tag/[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}")
            || path.matches("www\\.mintscan\\.io/(celestia|sei|osmosis|umee)/proposals(/[1-9][0-9]{0,15})?")
            || path.matches("wallet\\.keplr\\.app/chains/(celestia|sei|osmosis|umee)\\?tab=governance")
            || path.matches("snapshot\\.box/#/s:arbitrumfoundation\\.eth(/proposal/0x[a-fA-F0-9]{64})?")
            || path.equals("vote.arbitrum.foundation/")
            || path.matches("github\\.com/solana-foundation/solana-governance-proposals/blob/main/proposals/sgp-[0-9]{4,8}-[a-z0-9-]{1,120}\\.md")
            || path.equals("governance.solana.com/proposals")
            || path.equals("docs.governance.solana.com/")
            || path.equals("ethereum.org/zh-tw/governance/");
    }
}
