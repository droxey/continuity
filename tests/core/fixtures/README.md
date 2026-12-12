# Import fixture sources

The fixtures keep the conversation identifiers, mapping, active node, parent and child links, nullable root message, author role, message time and typed content fields reported from ChatGPT exports. All text, titles and identifiers in the tests are synthetic. The legacy fixture uses the single conversation-array layout. The shard fixture uses a numbered file and supports both conversation ID fields. Published examples describe these layouts. [Legacy export observations](https://github.com/fukami/minitrace/blob/main/docs/format-discovery.md) and [published shard record](https://github.com/Mintplex-Labs/anything-llm/issues/5564)

The graph tests use constructed branches and invalid inputs. These fixtures do not establish compatibility with every private export. [Empirical mapping and message definitions](https://github.com/eamonma/chatgpt-etl/blob/main/spec.md)
